#!/usr/bin/env python3
"""把「照片专辑」里的原片导入相簿源目录，并生成 src/photos.json。

- 原片与同名 MOV/MP4 原样复制到 src/assets/photos/<slug>/，供构建器转码、实况识别和原图下载。
- 拍摄时间只读取 EXIF DateTimeOriginal（带 OffsetTimeOriginal），不依赖文件名或文件修改时间。
- 没有 EXIF 的相册必须在 ALBUM_DATES 中声明实际拍摄日期；微信文件名中的导出时刻只用于同册稳定排序。
- 每张照片按拍摄时间新 → 旧排序（仅知日期时同日内按导出顺序）；相册按其中最新一张的拍摄时间排序。
- 按文件顶部的 COVER_FILES 从指定原片居中裁出 1:1 封面。
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path

try:
    from PIL import ExifTags, Image, ImageOps
    import pillow_heif
    pillow_heif.register_heif_opener()
except ImportError as exc:
    raise SystemExit("缺少 Pillow / pillow-heif，请先运行 python -m pip install -r tools/requirements.txt") from exc

ROOT = Path(__file__).resolve().parent.parent
IMAGE_EXTS = {".heic", ".heif", ".heics", ".heifs", ".hif", ".jpg", ".jpeg", ".png", ".webp", ".avif", ".tif", ".tiff", ".bmp", ".livp"}
COMPANION_EXTS = (".mov", ".MOV", ".mp4", ".MP4", ".m4v", ".M4V")
COVER_SIZE = 1600

# 源目录名 → 地址栏 slug。新增相册时在此补一行；键必须与「照片专辑」下的子目录同名。
SLUGS = {
    "校园": "campus",
    "苏州_HOME": "suzhou-home",
    "茅家埠": "maojiadang",
    "来自 zczzzzz": "from-zczzzzz",
    "AppleWallpaper": "apple-wallpaper",
    "清河坊": "qinghefang",
}
# 为各相册手动挑选的封面原片（文件名匹配不区分扩展名大小写）；居中裁成 1:1。
COVER_FILES = {
    "校园": "IMG_1017.HEIC",
    "苏州_HOME": "IMG_0016.HEIC",
    "茅家埠": "IMG_0327.HEIC",
    "来自 zczzzzz": "FullSizeRender.HEIC",
    "AppleWallpaper": "230804_Tess_Demo-IsleofSkye_CC_i203555.JPG",
    "清河坊": "微信图片_20261231122801_79_54.jpg",
}
# 集合页专辑名右侧的可选外链按钮（按相册目录名配置，写入 photos.json 的 link 字段）。
ALBUM_LINKS = {
    "来自 zczzzzz": {"label": "访问博客", "url": "https://zczzzzz0113.github.io/"},
}
# 缺少 EXIF 拍摄时间的相册需在这里手动声明实际拍摄日期（YYYY-MM-DD）。
# 微信文件名里的时间只是上传/导出时刻：仅用于同一相册内的稳定排序，不写入拍摄日期。
ALBUM_DATES = {
    "清河坊": "2026-12-30",
}


class MissingCaptureTime(ValueError):
    """照片没有可用的 EXIF 拍摄时间。"""


def _exif_value(exif, key_name):
    """读取主 IFD 或 Exif 子 IFD 中的命名标签（Pillow 的子 IFD 用数值键）。"""
    def tag_name(tag):
        try:
            return ExifTags.TAGS.get(int(tag), str(tag))
        except (TypeError, ValueError):
            return str(tag)

    try:
        sub = exif.get_ifd(0x8769)
    except Exception:
        sub = {}
    for tag, value in sub.items():
        if tag_name(tag) == key_name:
            return value
    for tag, value in exif.items():
        if tag_name(tag) == key_name:
            return value
    return None


def _normalize_offset(raw: str | None) -> str:
    if not raw:
        return ""
    raw = str(raw).strip()
    if raw.upper() == "Z":
        return "+00:00"
    m = re.fullmatch(r"([+-])(\d{2}):?(\d{2})", raw)
    if not m:
        return ""
    return f"{m.group(1)}{m.group(2)}:{m.group(3)}"


def read_taken_at(path: Path):
    """返回 (本地日期, 带时区拍摄时间字符串, 本地时间排序键)。

    只读 EXIF 拍摄时间，不把文件名中的上传/导出时刻或 mtime 当作拍摄时间。
    缺失时抛 MissingCaptureTime，由导入流程使用 ALBUM_DATES 中的手动日期。
    """
    with Image.open(path) as im:
        exif = im.getexif()
        dt_raw = _exif_value(exif, "DateTimeOriginal") or _exif_value(exif, "DateTimeDigitized") or _exif_value(exif, "DateTime")
        if not dt_raw:
            raise MissingCaptureTime(f"{path}: 没有 EXIF 拍摄时间（DateTimeOriginal）")
        try:
            local = datetime.strptime(str(dt_raw).strip(), "%Y:%m:%d %H:%M:%S")
        except ValueError as exc:
            raise ValueError(f"{path}: 无法解析 EXIF 拍摄时间 {dt_raw!r}") from exc
        subsec = _exif_value(exif, "SubSecTimeOriginal") or _exif_value(exif, "SubSecTimeDigitized")
        micro = 0
        if subsec:
            digits = "".join(ch for ch in str(subsec) if ch.isdigit())
            micro = int((digits + "000000")[:6])
            local = local.replace(microsecond=micro)
        offset = _normalize_offset(_exif_value(exif, "OffsetTimeOriginal") or _exif_value(exif, "OffsetTimeDigitized") or _exif_value(exif, "OffsetTime"))
        taken_at = local.isoformat(timespec="seconds" if not micro else "milliseconds") + offset
        return local.strftime("%Y-%m-%d"), taken_at, local


def wechat_upload_key(path: Path):
    """微信导出文件名内嵌的本地时刻（实际是上传/导出时间），仅供同册稳定排序。"""
    m = re.match(r"^微信图片_(\d{14})(?:_|$)", path.stem)
    if not m:
        return None
    try:
        return datetime.strptime(m.group(1), "%Y%m%d%H%M%S")
    except ValueError:
        return None


def companion_for(path: Path) -> list[Path]:
    """找到同名且同目录的 Apple 实况 MOV/MP4，或其他已支持的配对视频。"""
    if path.suffix.lower() == ".livp":
        return []
    out: list[Path] = []
    seen: set[Path] = set()
    for ext in COMPANION_EXTS:
        candidate = path.with_suffix(ext)
        if candidate.is_file() and candidate not in seen:
            out.append(candidate)
            seen.add(candidate)
    return out


def make_cover(source: Path, target: Path) -> None:
    """从已按 EXIF 转正的原片取最大居中正方形，再降到 1600×1600，无拉伸。"""
    with Image.open(source) as raw:
        im = ImageOps.exif_transpose(raw).convert("RGB")
        side = min(im.width, im.height)
        left = (im.width - side) // 2
        top = (im.height - side) // 2
        im = im.crop((left, top, left + side, top + side))
        im = im.resize((COVER_SIZE, COVER_SIZE), Image.Resampling.LANCZOS)
        target.parent.mkdir(parents=True, exist_ok=True)
        kwargs = {"quality": 92, "method": 6}
        icc = raw.info.get("icc_profile")
        if icc:
            kwargs["icc_profile"] = icc
        im.save(target, "WEBP", **kwargs)


def import_albums(source_dir: Path, site_dir: Path) -> list[dict]:
    photos_root = site_dir / "assets" / "photos"
    covers_root = site_dir / "assets" / "covers"
    # 只清理由本脚本管理的照片目录与封面目录，旧的示例图也会一起移除。
    for folder in (photos_root, covers_root):
        if folder.exists():
            shutil.rmtree(folder)
    photos_root.mkdir(parents=True, exist_ok=True)
    covers_root.mkdir(parents=True, exist_ok=True)

    album_dirs = sorted([p for p in source_dir.iterdir() if p.is_dir() and not p.name.startswith(".")], key=lambda p: p.name)
    albums: list[dict] = []
    live_pairs = 0
    for folder in album_dirs:
        if folder.name not in SLUGS:
            raise ValueError(f"未配置相册 slug：{folder.name}。请在 tools/import_albums.py 的 SLUGS 中补上。")
        slug = SLUGS[folder.name]
        dest_dir = photos_root / slug
        dest_dir.mkdir(parents=True, exist_ok=True)
        sources = sorted([p for p in folder.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_EXTS], key=lambda p: p.name.lower())
        if not sources:
            raise ValueError(f"相册目录里没有找到照片：{folder}")
        manual_date = ALBUM_DATES.get(folder.name)
        manual_day = None
        if manual_date:
            try:
                manual_day = datetime.strptime(manual_date, "%Y-%m-%d")
            except ValueError as exc:
                raise ValueError(f"ALBUM_DATES[{folder.name!r}] 的日期 {manual_date!r} 不是 YYYY-MM-DD") from exc
        entries = []
        for source in sources:
            try:
                date, taken_at, capture_key = read_taken_at(source)
                order_key = capture_key
            except MissingCaptureTime as exc:
                if manual_day is None:
                    raise ValueError(
                        f"{exc}。请在 tools/import_albums.py 的 ALBUM_DATES 中为相册「{folder.name}」声明实际拍摄日期（YYYY-MM-DD）；不要用上传时间代替"
                    ) from exc
                date = manual_date
                taken_at = manual_date
                capture_key = manual_day
                # 同一拍摄日的顺序只借用导出顺序，时间本身不冒充拍摄时间。
                order_key = wechat_upload_key(source) or manual_day
            rel = source.relative_to(folder).as_posix()
            # 子目录层级一并保留，防止未来同名文件碰撞；当前各相册都是平铺的。
            target = dest_dir / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            for companion in companion_for(source):
                shutil.copy2(companion, target.with_suffix(companion.suffix))
                live_pairs += 1
            entries.append({
                "capture_key": capture_key,
                "order_key": order_key,
                "photo": {
                    "src": f"assets/photos/{slug}/{rel}",
                    "original": f"assets/photos/{slug}/{rel}",
                    "caption": "",
                    "date": date,
                    "takenAt": taken_at,
                },
            })
        entries.sort(key=lambda x: (x["capture_key"], x["order_key"]), reverse=True)
        cover_name = COVER_FILES.get(folder.name)
        cover_src = next((p for p in sources if p.name.lower() == (cover_name or "").lower()), None)
        if cover_src is None:
            raise ValueError(f"找不到 {folder.name} 的封面原片 {cover_name!r}（见 tools/import_albums.py COVER_FILES）")
        cover_path = covers_root / f"{slug}.webp"
        make_cover(cover_src, cover_path)
        latest = entries[0]
        album = {
            "_sort_key": (latest["capture_key"], latest["order_key"]),
            "slug": slug,
            "title": folder.name,
            "date": latest["photo"]["date"],
            "takenAt": latest["photo"]["takenAt"],
            "cover": f"assets/covers/{slug}.webp",
            "desc": "",
            "photos": [x["photo"] for x in entries],
        }
        if folder.name in ALBUM_LINKS:
            album["link"] = dict(ALBUM_LINKS[folder.name])
        albums.append(album)
    albums.sort(key=lambda a: a["_sort_key"], reverse=True)
    for a in albums:
        a.pop("_sort_key", None)
    print(f"导入 {len(albums)} 个相册、{sum(len(a['photos']) for a in albums)} 张照片；发现 {live_pairs} 个实况视频配对。")
    return albums


def main() -> int:
    parser = argparse.ArgumentParser(description="把照片专辑的原片与实拍时间导入 src/photos.json")
    parser.add_argument("--source", type=Path, default=ROOT / "照片专辑", help="原片目录（默认：项目根/照片专辑）")
    parser.add_argument("--site", type=Path, default=ROOT / "src", help="站点源目录（默认：src）")
    args = parser.parse_args()
    source = args.source.resolve()
    site = args.site.resolve()
    if not source.is_dir():
        raise SystemExit(f"找不到原片目录：{source}")
    if not (site / "photos.json").is_file():
        raise SystemExit(f"不是有效的站点源目录（缺 photos.json）：{site}")
    data = json.loads((site / "photos.json").read_text(encoding="utf-8"))
    data["albums"] = import_albums(source, site)
    (site / "photos.json").write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    print("已写入 src/photos.json。下一步：node tools/build.mjs")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError) as exc:
        print(f"导入失败：{exc}", file=sys.stderr)
        raise SystemExit(1)
