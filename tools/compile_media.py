#!/usr/bin/env python3
"""相簿 · 多格式照片编译器（构建时运行，不需要浏览器端转码）。

读取 src/photos.json 引用的本地图片/矢量图/实况照片，把浏览器不能直接显示的格式
编译成标准 WebP / MP4 衍生文件，输出到 assets/compiled/，并在 stdout 返回清单。
只读源文件；构建数据由 tools/build.mjs 改写到根目录的 photos.json。
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import mmap
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

VERSION = 1
PREVIEW_MAX = 2400             # 衍生长边上限（px）
THUMB_MAX = 640                # 首页/集合/抽屉/相册瀑布流网格的小缩略图长边上限
WEBP_QUALITY = 88
THUMB_WEBP_QUALITY = 78
FULL_WEBP_QUALITY = 95        # 灯箱按需加载的全尺寸高清档
VIDEO_MAX_WIDTH = 1920

HEIF_EXTS = {".heic", ".heif", ".heics", ".heifs", ".hif"}
RASTER_EXTS = {".tif", ".tiff", ".bmp", ".jfif"} | HEIF_EXTS
DOC_EXTS = {".ai", ".eps", ".epsf", ".pdf"}
LIVE_PACKAGE_EXTS = {".livp"}
NATIVE_BROWSER_EXTS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif", ".svg", ".apng"}
THUMBABLE_NATIVE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".avif"}  # 静态原生图才另存网格小图；GIF/SVG/APNG 不转
COMPANION_VIDEO_EXTS = (".mov", ".mp4", ".m4v")
HEIF_BRANDS = {b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1", b"heim", b"heis", b"hevm", b"hevs"}
VIDEO_EXTS = {".mov", ".mp4", ".m4v"}

HERE = Path(__file__).resolve().parent
PROJECT_ROOT = HERE.parent


class MediaCompileError(RuntimeError):
    """面向用户的编译错误。"""


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def load_dependencies() -> None:
    global Image, ImageOps, pillow_heif, pymupdf
    try:
        from PIL import Image, ImageOps
    except ImportError as exc:
        raise SystemExit("缺少 Pillow。请运行: python -m pip install -r tools/requirements.txt") from exc
    try:
        import pillow_heif
        pillow_heif.register_heif_opener()
    except ImportError as exc:
        raise SystemExit("缺少 pillow-heif。请运行: python -m pip install -r tools/requirements.txt") from exc
    try:
        import pymupdf
    except ImportError:
        try:
            import fitz as pymupdf  # 旧版 PyMuPDF 的导入名
        except ImportError:
            pymupdf = None


def find_ghostscript() -> Path | None:
    """优先 PATH，其次自动寻找 Ghostscript / TeX Live 内置的 Ghostscript。"""
    for env_name in ("ALBUM_GHOSTSCRIPT", "GHOSTSCRIPT"):
        val = os.environ.get(env_name)
        if val and Path(val).is_file():
            return Path(val)
    names = ("gswin64c", "gswin32c", "gs") if os.name == "nt" else ("gs",)
    for name in names:
        found = shutil.which(name)
        if found:
            return Path(found)
    candidates: list[Path] = []
    kp = shutil.which("kpsewhich")
    if kp:
        try:
            root = subprocess.run([kp, "--var-value=TEXMFROOT"], capture_output=True, text=True, timeout=15)
            if root.returncode == 0 and root.stdout.strip():
                candidates.append(Path(root.stdout.strip()) / "tlpkg/tlgs/bin/gswin64c.exe")
        except (OSError, subprocess.SubprocessError):
            pass
    ep = shutil.which("epstopdf")
    if ep:
        for ancestor in Path(ep).resolve().parents:
            candidates.append(ancestor / "tlpkg/tlgs/bin/gswin64c.exe")
            candidates.append(ancestor / "tlpkg/tlgs/bin/gs.exe")
    if os.name == "nt":
        for base in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)")):
            if base:
                candidates.extend(Path(base).glob("gs/gs*/bin/gswin64c.exe"))
                candidates.extend(Path(base).glob("gs/gs*/bin/gswin32c.exe"))
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return None


def _ghostscript_env(gs: Path) -> dict[str, str]:
    """让独立安装及 TeX Live 内置的 Ghostscript 都能找到 Init/lib/Font 资源。"""
    env = os.environ.copy()
    if env.get("GS_LIB"):
        return env
    install_root = gs.parent.parent
    resource = install_root / "Resource"
    dirs: list[Path] = []
    for name in ("Resource/Init", "lib", "kanji", "iccprofiles"):
        candidate = install_root / name
        if candidate.is_dir():
            dirs.append(candidate)
    if resource.is_dir():
        # TeX Live 的 Ghostscript 使用扁平自定义布局，字体/编码/CMap 散落在多个 Resource 子目录。
        dirs.extend(sorted(p for p in resource.iterdir() if p.is_dir()))
    init = resource / "Init" / "gs_init.ps"
    if (install_root / "Resource").is_dir() and init.is_file():
        env["GS_LIB"] = os.pathsep.join(str(p) for p in dict.fromkeys(dirs))
    return env


def require_tool(name: str) -> str:
    env_name = "ALBUM_" + name.upper()
    if os.environ.get(env_name):
        return os.environ[env_name]
    found = shutil.which(name)
    if not found:
        raise MediaCompileError(f"未找到 {name}。实况照片 / 视频编译需要 ffmpeg（含 ffprobe）。")
    return found


def _safe_stem(path: Path) -> str:
    stem = re.sub(r"[^A-Za-z0-9._-]+", "-", path.stem).strip("._-")
    return (stem or "image")[:48]


def _image_size(im) -> tuple[int, int]:
    return int(im.width), int(im.height)


def _as_web_mode(im):
    """EXIF 转正 → 透明通道保留 → 统一为 RGB / RGBA。"""
    im = ImageOps.exif_transpose(im)
    if im.mode in ("RGB", "RGBA") and "transparency" not in im.info:
        return im
    if im.mode in ("RGBA", "LA", "PA", "RGBa", "La") or "transparency" in im.info:
        return im.convert("RGBA")
    return im.convert("RGB")


def _fit_max(im, max_side: int):
    w, h = _image_size(im)
    if max(w, h) <= max_side:
        return im
    scale = max_side / max(w, h)
    size = (max(1, round(w * scale)), max(1, round(h * scale)))
    return im.resize(size, Image.Resampling.LANCZOS)


def _fit_preview(im):
    return _fit_max(im, PREVIEW_MAX)


def _fit_thumb(im):
    return _fit_max(im, THUMB_MAX)


def _save_webp(im, dst: Path, *, quality: int = WEBP_QUALITY) -> tuple[int, int]:
    dst.parent.mkdir(parents=True, exist_ok=True)
    kwargs = {"quality": quality, "method": 4}
    icc = im.info.get("icc_profile")
    if icc:
        kwargs["icc_profile"] = icc
    im.save(dst, "WEBP", **kwargs)
    return _image_size(im)


def _transcoded_video(input_path: Path, output: Path, *, kind: str) -> dict:
    """把任意手机实况视频转成浏览器可播的 H.264/AAC MP4（保留声音）。"""
    ffmpeg = require_tool("ffmpeg")
    ffprobe = require_tool("ffprobe")
    output.parent.mkdir(parents=True, exist_ok=True)
    scale = "scale=w='trunc(min(1920,iw)/2)*2':h=-2:flags=lanczos"
    cmd = [
        ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(input_path),
        "-map", "0:v:0", "-map", "0:a:0?",
        "-vf", scale, "-c:v", "libx264", "-preset", "medium", "-crf", "23",
        "-pix_fmt", "yuv420p", "-profile:v", "high", "-level", "4.0",
        "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(output),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300)
    if proc.returncode != 0 or not output.is_file() or output.stat().st_size == 0:
        detail = (proc.stderr or "").strip()[-1000:]
        raise MediaCompileError(f"实况视频转码失败（{input_path.name}）：{detail or 'ffmpeg 返回错误'}")
    meta = _probe_video(output, ffprobe)
    if not meta:
        raise MediaCompileError(f"实况视频转码后无法读取：{input_path.name}")
    return {"kind": kind, **meta}


def _probe_video(path: Path, ffprobe: str | None = None) -> dict | None:
    ffprobe = ffprobe or require_tool("ffprobe")
    try:
        proc = subprocess.run([
            ffprobe, "-v", "error", "-select_streams", "v:0",
            "-show_entries", "stream=codec_name,width,height:format=duration",
            "-of", "json", str(path),
        ], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=40)
    except (OSError, subprocess.SubprocessError):
        return None
    if proc.returncode != 0:
        return None
    try:
        data = json.loads(proc.stdout)
        streams = data.get("streams") or []
        if not streams:
            return None
        stream = streams[0]
        duration = float((data.get("format") or {}).get("duration") or 0)
        return {
            "codec": stream.get("codec_name", ""),
            "width": int(stream.get("width") or 0),
            "height": int(stream.get("height") or 0),
            "duration": round(duration, 3),
        }
    except (ValueError, TypeError, json.JSONDecodeError):
        return None


class MediaCompiler:
    def __init__(self, src: Path, out: Path):
        self.src = src.resolve()
        self.root = self.src.parent
        self.out = out.resolve()
        self.cache: dict[str, dict] = {}
        self.stats = {"compiled": 0, "native": 0, "live": 0, "failed": 0}

    def url(self, path: Path) -> str:
        return path.resolve().relative_to(self.root).as_posix()

    def resolve_ref(self, ref: str) -> Path:
        rel = ref.replace("\\", "/").lstrip("/")
        path = (self.src / rel).resolve()
        if path != self.src and self.src not in path.parents:
            raise MediaCompileError(f"素材路径越出 src/：{ref}")
        if not path.is_file():
            raise MediaCompileError(f"找不到照片：{ref}（应位于 src/{rel}）")
        return path

    def asset_dir(self, ref: str, path: Path) -> Path:
        digest = hashlib.sha1(ref.encode("utf-8")).hexdigest()[:10]
        return self.out / f"{_safe_stem(path)}-{digest}"

    def compile_ref(self, ref: str) -> dict | None:
        if not isinstance(ref, str) or not ref.strip():
            return None
        lowered = ref.strip().lower()
        if lowered.startswith(("http://", "https://", "data:", "//", "blob:")):
            return None  # 远程地址与 data URL 原样保留
        if ref in self.cache:
            return self.cache[ref]
        path = self.resolve_ref(ref)
        ext = path.suffix.lower()
        if ext in LIVE_PACKAGE_EXTS:
            result = self._compile_livp(ref, path)
        elif ext in RASTER_EXTS:
            result = self._compile_raster(ref, path)
        elif ext in NATIVE_BROWSER_EXTS:
            result = self._compile_native(ref, path)
        elif ext in DOC_EXTS:
            result = self._compile_document(ref, path)
        else:
            supported = ", ".join(sorted(NATIVE_BROWSER_EXTS | RASTER_EXTS | DOC_EXTS | LIVE_PACKAGE_EXTS))
            raise MediaCompileError(f"不支持的图片扩展名 {ext or '（无）'}：{ref}。支持：{supported}")
        self.cache[ref] = result
        return result

    def _base_result(self, *, src: str, kind: str, source_format: str, width: int = 0, height: int = 0, **extra) -> dict:
        info = {"src": src, "kind": kind, "sourceFormat": source_format, "width": width, "height": height}
        info.update({k: v for k, v in extra.items() if v is not None})
        return info

    def _maybe_make_live(self, path: Path, out_dir: Path, source_format: str):
        """返回实况视频信息：内嵌 Android Motion Photo，或同名配对 MOV/MP4。"""
        range_info = self._find_embedded_motion(path)
        if range_info:
            start, end, kind = range_info
            with tempfile.TemporaryDirectory(prefix="album-motion-") as td:
                tmp = Path(td) / "embedded.mp4"
                self._copy_range(path, tmp, start, end)
                video = _transcoded_video(tmp, out_dir / "motion.mp4", kind=kind)
            video["video"] = self.url(out_dir / "motion.mp4")
            video["source"] = "embedded"
            return video
        companion = self._find_companion(path)
        if companion:
            kind = "apple-pair" if companion.suffix.lower() == ".mov" else "paired-video"
            video = _transcoded_video(companion, out_dir / "motion.mp4", kind=kind)
            video["video"] = self.url(out_dir / "motion.mp4")
            video["source"] = "companion"
            return video
        return None

    def _find_companion(self, path: Path) -> Path | None:
        if path.suffix.lower() not in ({".jpg", ".jpeg", ".png"} | HEIF_EXTS):
            return None
        for ext in COMPANION_VIDEO_EXTS:
            for candidate_ext in (ext, ext.upper()):
                q = path.with_suffix(candidate_ext)
                if q.is_file():
                    return q
        return None

    def _copy_range(self, src: Path, dst: Path, start: int, end: int) -> None:
        remaining = end - start
        with open(src, "rb") as fin, open(dst, "wb") as fout:
            fin.seek(start)
            while remaining > 0:
                chunk = fin.read(min(1024 * 1024, remaining))
                if not chunk:
                    break
                fout.write(chunk)
                remaining -= len(chunk)
        if remaining != 0:
            raise MediaCompileError(f"提取内嵌实况视频失败：{src.name}")

    def _find_embedded_motion(self, path: Path) -> tuple[int, int, str] | None:
        """Google/Android Motion Photo 通常是在 JPEG/HEIC 末尾拼接一段 MP4。

        读取 XMP 中的 MicroVideoOffset / MotionPhoto 段的 Length；读不到时扫描拼接的
        第二个 ftyp 盒，并实际用 ffprobe 验证候选，避免把封面数据误认成视频。
        """
        if path.suffix.lower() not in ({".jpg", ".jpeg"} | HEIF_EXTS):
            return None
        total = path.stat().st_size
        if total < 2048:
            return None
        with open(path, "rb") as f:
            head = f.read(min(total, 2_000_000))
        if b"MotionPhoto" not in head and b"MicroVideo" not in head and b"ftyp" not in head[-4_000_000:]:
            # 仍可能在后面；交给 ftyp 扫描即可（这个快速判断只跳过明显的普通照片）
            pass
        candidates: list[int] = []
        for m in re.finditer(rb"MicroVideoOffset\s*[=:]\s*[\"\']?(\d+)", head):
            off = int(m.group(1))
            if 0 < off < total:
                candidates.append(total - off)
        for m in re.finditer(rb"Item:Semantic\s*=\s*[\"\']MotionPhoto[\"\']", head):
            window = head[max(0, m.start() - 500): m.start() + 1500]
            lm = re.search(rb"Item:Length\s*=\s*[\"\'](\d+)[\"\']", window)
            if lm:
                length = int(lm.group(1))
                if 0 < length < total:
                    candidates.append(total - length)
        try:
            with open(path, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as mm:
                pos = 0
                while True:
                    idx = mm.find(b"ftyp", pos)
                    if idx < 0:
                        break
                    start = idx - 4
                    pos = idx + 4
                    if start <= 0 or total - start < 512:
                        continue
                    size = int.from_bytes(mm[start:idx], "big")
                    brand = bytes(mm[idx + 4: idx + 8])
                    if brand in HEIF_BRANDS or size < 8:
                        continue
                    candidates.append(start)
        except (OSError, ValueError):
            pass
        seen: set[int] = set()
        ordered = [x for x in candidates if not (x in seen or seen.add(x))]
        if not ordered:
            return None
        with tempfile.TemporaryDirectory(prefix="album-probe-") as td:
            tmp = Path(td) / "candidate.mp4"
            for start in ordered:
                if not (0 <= start < total):
                    continue
                self._copy_range(path, tmp, start, total)
                if _probe_video(tmp):
                    return start, total, "android-motion"
        return None

    def _compile_native(self, ref: str, path: Path) -> dict:
        ext = path.suffix.lower()
        if ext == ".svg":
            try:
                import xml.etree.ElementTree as ET
                root = ET.parse(path).getroot()
                if not root.tag.lower().endswith("svg"):
                    raise ValueError("根节点不是 <svg>")
            except Exception as exc:
                raise MediaCompileError(f"SVG 解析失败：{ref}（{exc}）") from exc
            self.stats["native"] += 1
            return self._base_result(src=ref, kind="native-svg", source_format="svg")
        try:
            with Image.open(path) as im:
                im.verify()
        except Exception as exc:
            raise MediaCompileError(f"图片损坏或不是有效的 {ext} 文件：{ref}（{exc}）") from exc
        result = self._base_result(src=ref, kind="native", source_format=ext.lstrip("."))
        out_dir = self.asset_dir(ref, path)
        if ext in THUMBABLE_NATIVE_EXTS:
            try:
                with Image.open(path) as raw:
                    if not getattr(raw, "is_animated", False):
                        display = _as_web_mode(ImageOps.exif_transpose(raw))
                        w, h = _image_size(display)
                        result["width"], result["height"] = w, h
                        if max(w, h) > THUMB_MAX:
                            thumb_dst = out_dir / f"{_safe_stem(path)}-thumb.webp"
                            _save_webp(_fit_thumb(display), thumb_dst, quality=THUMB_WEBP_QUALITY)
                            result["thumb"] = self.url(thumb_dst)
            except Exception as exc:
                raise MediaCompileError(f"无法生成原生图片缩略图：{ref}（{exc}）") from exc
        live = self._maybe_make_live(path, out_dir, ext.lstrip("."))
        if live:
            live["poster"] = ref
            result["live"] = live
            self.stats["live"] += 1
        self.stats["native"] += 1
        return result

    def _compile_raster(self, ref: str, path: Path) -> dict:
        ext = path.suffix.lower()
        out_dir = self.asset_dir(ref, path)
        dst = out_dir / f"{_safe_stem(path)}.webp"
        try:
            with Image.open(path) as raw:
                pages = int(getattr(raw, "n_frames", 1) or 1)
                raw.seek(0)
                oriented = ImageOps.exif_transpose(raw)
                display = _as_web_mode(oriented)
                full_w, full_h = _image_size(display)
                preview = _fit_preview(display)
                w, h = _save_webp(preview, dst)
        except Exception as exc:
            raise MediaCompileError(f"无法解码 {ext} 图片：{ref}（{exc}）") from exc
        result = self._base_result(src=self.url(dst), kind="compiled-raster", source_format=ext.lstrip("."), width=w, height=h, pages=pages)
        # 网格单用最长边 640 的小缩略图；src 是 2400 预览，打开灯箱时由前端改取高清档。
        if max(w, h) <= THUMB_MAX:
            result["thumb"] = result["src"]
        else:
            thumb_dst = out_dir / f"{_safe_stem(path)}-thumb.webp"
            _save_webp(_fit_thumb(display), thumb_dst, quality=THUMB_WEBP_QUALITY)
            result["thumb"] = self.url(thumb_dst)
        # 原片没有被改写，下载入口还会提供 src 里原封不动的原图。
        if (full_w, full_h) == (w, h):
            result["full"] = result["src"]
        else:
            full_dst = out_dir / f"{_safe_stem(path)}-full.webp"
            _save_webp(display, full_dst, quality=FULL_WEBP_QUALITY)
            result["full"] = self.url(full_dst)
        self.stats["compiled"] += 1
        live = self._maybe_make_live(path, out_dir, ext.lstrip("."))
        if live:
            live["poster"] = result["src"]
            result["live"] = live
            self.stats["live"] += 1
        if pages > 1:
            log(f"  ℹ {ref}: 多页文件，当前显示第 1 / {pages} 页")
        log(f"  → {ref} → {self.url(dst)} ({w}×{h} 预览)" + (f" + 高清 {full_w}×{full_h}" if (full_w, full_h) != (w, h) else ""))
        return result

    def _compile_livp(self, ref: str, path: Path) -> dict:
        out_dir = self.asset_dir(ref, path)
        if not zipfile.is_zipfile(path):
            # 少数导出工具只是把单张 HEIC/JPG 改了扩展名，按普通图片兜底。
            dst = out_dir / f"{_safe_stem(path)}.webp"
            try:
                with Image.open(path) as raw:
                    oriented = ImageOps.exif_transpose(raw)
                    display = _fit_preview(_as_web_mode(oriented))
                    w, h = _save_webp(display, dst)
            except Exception as exc:
                raise MediaCompileError(f"LIVP 既不是 ZIP 实况包，也不是可解码图像：{ref}（{exc}）") from exc
            self.stats["compiled"] += 1
            log(f"  → {ref} → {self.url(dst)} (LIVP 内只有静态图)")
            return self._base_result(src=self.url(dst), kind="compiled-raster", source_format="livp", width=w, height=h)
        try:
            with zipfile.ZipFile(path) as zf:
                entries = [i for i in zf.infolist() if not i.is_dir()
                           and not i.filename.startswith("__MACOSX/")
                           and not Path(i.filename).name.startswith(".")]
                images = sorted([i for i in entries if Path(i.filename).suffix.lower() in ({".heic", ".heif", ".jpg", ".jpeg", ".png", ".webp"} | HEIF_EXTS)], key=lambda i: i.file_size, reverse=True)
                videos = sorted([i for i in entries if Path(i.filename).suffix.lower() in VIDEO_EXTS], key=lambda i: i.file_size, reverse=True)
                if not images:
                    raise MediaCompileError(f"LIVP 压缩包内没有可读的静态图：{ref}")
                image_entry = images[0]
                payload = zf.read(image_entry)
                with Image.open(io.BytesIO(payload)) as raw:
                    oriented = ImageOps.exif_transpose(raw)
                    display = _fit_preview(_as_web_mode(oriented))
                    dst = out_dir / f"{_safe_stem(path)}.webp"
                    w, h = _save_webp(display, dst)
                poster = self.url(dst)
                live = None
                if videos:
                    video_entry = videos[0]
                    with tempfile.TemporaryDirectory(prefix="album-livp-") as td:
                        tmp = Path(td) / ("clip" + (Path(video_entry.filename).suffix.lower() or ".mov"))
                        with zf.open(video_entry) as zin, open(tmp, "wb") as zout:
                            shutil.copyfileobj(zin, zout, length=1024 * 1024)
                        live = _transcoded_video(tmp, out_dir / "motion.mp4", kind="apple-livp")
                    live["video"] = self.url(out_dir / "motion.mp4")
                    live["source"] = "livp"
                    live["poster"] = poster
                    self.stats["live"] += 1
        except MediaCompileError:
            raise
        except Exception as exc:
            raise MediaCompileError(f"LIVP 实况包解析失败：{ref}（{exc}）") from exc
        self.stats["compiled"] += 1
        log(f"  → {ref} → {poster} ({w}×{h})" + (" + 实况视频" if live else ""))
        result = self._base_result(src=poster, kind="compiled-raster", source_format="livp", width=w, height=h)
        if live:
            result["live"] = live
        return result

    def _compile_document(self, ref: str, path: Path) -> dict:
        ext = path.suffix.lower()
        out_dir = self.asset_dir(ref, path)
        dst = out_dir / f"{_safe_stem(path)}.webp"
        try:
            prefix = path.read_bytes()[:1024]
        except OSError as exc:
            raise MediaCompileError(f"无法读取矢量文件：{ref}（{exc}）") from exc
        is_pdf = b"%PDF-" in prefix
        pages = 1
        if is_pdf and pymupdf is not None:
            try:
                w, h, pages = self._render_pdf(path, dst)
            except Exception as exc:
                raise MediaCompileError(f"PDF/AI 页面渲染失败：{ref}（{exc}）") from exc
        elif is_pdf and pymupdf is None:
            raise MediaCompileError(f"渲染 {ref} 需要 PyMuPDF，请运行: python -m pip install -r tools/requirements.txt")
        else:
            # EPS 以及旧版 PostScript-based AI，用 Ghostscript 渲染。
            gs = find_ghostscript()
            if not gs:
                raise MediaCompileError(f"渲染 {ref} 需要 Ghostscript，但未找到 gs/gswin64c。可设置环境变量 ALBUM_GHOSTSCRIPT 指向可执行文件，或安装 Ghostscript。")
            try:
                w, h = self._render_postscript(path, dst, gs)
            except MediaCompileError:
                raise
            except Exception as exc:
                hint = "。旧版 .ai 若失败，请在 Illustrator 另存时勾选 “Create PDF Compatible File”" if ext in (".ai", ".eps", ".epsf") else ""
                raise MediaCompileError(f"矢量图渲染失败：{ref}（{exc}）{hint}") from exc
        self.stats["compiled"] += 1
        log(f"  → {ref} → {self.url(dst)} ({w}×{h}，{pages} 页显示首页)")
        return self._base_result(src=self.url(dst), kind="compiled-vector", source_format=ext.lstrip("."), width=w, height=h, pages=pages)

    @staticmethod
    def _render_pdf(path: Path, dst: Path) -> tuple[int, int, int]:
        doc = pymupdf.open(path)
        try:
            if doc.page_count < 1:
                raise ValueError("空文档")
            page = doc.load_page(0)
            rect = page.rect
            longest = max(float(rect.width), float(rect.height), 1.0)
            dpi = min(300.0, max(110.0, PREVIEW_MAX * 72.0 / longest))
            zoom = dpi / 72.0
            pixmap = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), colorspace=pymupdf.csRGB, alpha=False)
            image = Image.frombytes("RGB", (pixmap.width, pixmap.height), pixmap.samples)
            image = _fit_preview(image)
            w, h = _save_webp(image, dst)
            return w, h, int(doc.page_count)
        finally:
            doc.close()

    @staticmethod
    def _render_postscript(path: Path, dst: Path, gs: Path) -> tuple[int, int]:
        header = path.read_bytes()[:1_000_000].decode("latin-1", errors="ignore")
        width = height = 0.0
        for pattern in (r"^%%BoundingBox:\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)",
                        r"^%%HiResBoundingBox:\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)"):
            m = re.search(pattern, header, re.MULTILINE)
            if m:
                x0, y0, x1, y1 = map(float, m.groups())
                width, height = abs(x1 - x0), abs(y1 - y0)
                if width > 0 and height > 0:
                    break
        longest_in = max(width, height) / 72.0 if max(width, height) > 0 else 8.5
        dpi = int(min(300, max(24, PREVIEW_MAX / longest_in)))
        with tempfile.TemporaryDirectory(prefix="album-gs-") as td:
            png = Path(td) / "page.png"
            cmd = [str(gs), "-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-dEPSCrop",
                   f"-r{dpi}", "-dTextAlphaBits=4", "-dGraphicsAlphaBits=4",
                   "-sDEVICE=pngalpha", f"-sOutputFile={png}", str(path)]
            proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120, env=_ghostscript_env(gs))
            if proc.returncode != 0 or not png.is_file():
                detail = (proc.stderr or proc.stdout or "").strip()[-1000:]
                raise MediaCompileError(f"Ghostscript 渲染失败（{path.name}）：{detail or '未生成页面'}")
            with Image.open(png) as rendered:
                rendered.load()
                display = _fit_preview(_as_web_mode(rendered))
                return _save_webp(display, dst)


def iter_refs(data: dict):
    site = data.get("site") or {}
    for key in ("avatar", "cover"):
        if isinstance(site.get(key), str) and site[key].strip():
            yield site, key
    for album in data.get("albums") or []:
        if isinstance(album, dict) and isinstance(album.get("cover"), str) and album["cover"].strip():
            yield album, "cover"
        for photo in album.get("photos") or []:
            if isinstance(photo, dict) and isinstance(photo.get("src"), str) and photo["src"].strip():
                yield photo, "src"


def main() -> int:
    parser = argparse.ArgumentParser(description="把相簿中的各种照片编译为浏览器可查看的 WebP / MP4 衍生文件")
    parser.add_argument("--src", type=Path, default=PROJECT_ROOT / "src", help="手写源目录（含 photos.json）")
    parser.add_argument("--out", type=Path, default=None, help="衍生文件输出目录（默认 <root>/assets/compiled）")
    parser.add_argument("--data", type=Path, default=None, help="可选的另一个 photos.json（测试用）")
    args = parser.parse_args()
    load_dependencies()
    src = args.src.resolve()
    out = args.out.resolve() if args.out else src.parent / "assets" / "compiled"
    data_path = args.data.resolve() if args.data else src / "photos.json"
    data = json.loads(data_path.read_text(encoding="utf-8"))
    out.mkdir(parents=True, exist_ok=True)
    compiler = MediaCompiler(src, out)
    assets: dict[str, dict] = {}
    errors: list[str] = []
    for owner, key in iter_refs(data):
        ref = owner[key]
        if ref in assets:
            continue
        try:
            result = compiler.compile_ref(ref)
        except MediaCompileError as exc:
            errors.append(str(exc))
            continue
        if result is not None:
            assets[ref] = result
    if errors:
        for error in errors:
            log("✗ " + error)
        log(f"媒体编译失败：{len(errors)} 个问题。已取消本次构建。")
        return 1
    log(f"media compiler v{VERSION}: {compiler.stats['compiled']} 个衍生图, {compiler.stats['native']} 个原生直用, {compiler.stats['live']} 段实况视频")
    print(json.dumps({"version": VERSION, "assets": assets}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except MediaCompileError as exc:
        log("✗ " + str(exc))
        raise SystemExit(1)
