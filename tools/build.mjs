#!/usr/bin/env node
/* 相簿构建：把 src/ 手写源发布到仓库根目录（GitHub Pages 只服务根目录）。
   1) 读取 src/photos.json
   2) 跑 tools/compile_media.py：HEIC/TIFF/BMP/AI/EPS/LIVP/实况照片 → 浏览器可读衍生文件
   3) 把编译后的地址与实况视频信息写进构建数据
   4) 内联为各页 <script id="album-data">（__ALBUM_DATA__ 标记；"<" 转义 \u003c 防脚本提早闭合）
   5) 复制 assets/ 与 photos.json 到根目录
   零 npm 依赖，仅 node: 内置模块。用法：node tools/build.mjs
   媒体编译需要 Python 依赖与 ffmpeg，见 tools/requirements.txt 和 README。 */
import { readFile, writeFile, cp, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const src = join(root, "src");

const data = JSON.parse(await readFile(join(src, "photos.json"), "utf8"));
// 更新信息单独一份小 JSON，改更新不必碰 photos.json 的照片清单。
const updates = JSON.parse(await readFile(join(src, "updates.json"), "utf8"));
if (!Array.isArray(updates)) throw new Error("src/updates.json 必须是数组");
const updateDates = new Set();
for (const u of updates) {
  if (!u || typeof u.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(u.date)) throw new Error("src/updates.json 每条都要有 YYYY-MM-DD 的 date");
  if (updateDates.has(u.date)) throw new Error("src/updates.json 每天只能有一条日总结：" + u.date);
  if (typeof u.title !== "string" || !u.title.trim()) throw new Error("src/updates.json 的日总结缺少标题：" + u.date);
  if (typeof u.text !== "string" || !u.text.trim() || /[\r\n]/.test(u.text)) throw new Error("src/updates.json 的日总结必须是一段话：" + u.date);
  updateDates.add(u.date);
}
data.updates = updates;
// 先整棵重建发布资源，避免删掉的示例照片/旧封面继续留在根目录。
await rm(join(root, "assets"), { recursive: true, force: true });
await cp(join(src, "assets"), join(root, "assets"), { recursive: true });
await cp(join(src, "site.webmanifest"), join(root, "site.webmanifest"));
// 浏览器会自动探测根路径图标；其余尺寸由 head 中的 link 与 manifest 明确引用。
await cp(join(src, "assets", "icons", "favicon.ico"), join(root, "favicon.ico"));
const outDir = join(root, "assets", "compiled");
await rm(outDir, { recursive: true, force: true });   // 只清衍生目录，原始照片不动

/* 找可用的 Python：ALBUM_PYTHON 优先；Windows 常见的是 python / py -3。 */
function mediaCompile() {
  const script = join(root, "tools", "compile_media.py");
  const candidates = process.env.ALBUM_PYTHON
    ? [{ cmd: process.env.ALBUM_PYTHON, prefix: [] }]
    : process.platform === "win32"
      ? [{ cmd: "python", prefix: [] }, { cmd: "py", prefix: ["-3"] }, { cmd: "python3", prefix: [] }]
      : [{ cmd: "python3", prefix: [] }, { cmd: "python", prefix: [] }];
  let unavailable = true;
  for (const { cmd, prefix } of candidates) {
    const result = spawnSync(cmd, [...prefix, "-X", "utf8", script, "--src", src, "--out", outDir], {
      cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
    });
    if (result.error && result.error.code === "ENOENT") continue;  // 试下一个解释器
    unavailable = false;
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error("媒体编译失败（退出码 " + result.status + "）");
    try { return JSON.parse(result.stdout); }
    catch { throw new Error("媒体编译器没有返回有效的 JSON 清单"); }
  }
  if (unavailable) throw new Error("找不到 Python。请安装 Python 3.10+ 并运行 python -m pip install -r tools/requirements.txt");
  throw new Error("媒体编译器启动失败");
}

const compiled = mediaCompile();

/* 原地修改内存中的数据；src/photos.json 不变。 */
function upgradeRef(owner, key) {
  const ref = owner[key];
  const info = compiled.assets && compiled.assets[ref];
  if (info) owner[key] = info.src;
  return info;
}
if (data.site) {
  if (data.site.avatar) upgradeRef(data.site, "avatar");
  if (data.site.cover) upgradeRef(data.site, "cover");
}
for (const album of data.albums || []) {
  if (album.cover) upgradeRef(album, "cover");
  for (const photo of album.photos || []) {
    if (!photo.src) continue;
    const ref = photo.src;
    const info = upgradeRef(photo, "src");
    if (!info) continue;
    photo.originalSrc = ref;
    if (info.width) photo.width = info.width;
    if (info.height) photo.height = info.height;
    if (info.full) photo.full = info.full;
    if (info.thumb) photo.thumb = info.thumb;
    if (info.sourceFormat) photo.sourceFormat = info.sourceFormat;
    if (info.live) photo.live = info.live;
  }
}

const inline = JSON.stringify(data).replace(/</g, "\\u003c");

const pages = ["index.html", "collection.html", "album.html", "404.html"];
for (const name of pages) {
  let html = await readFile(join(src, name), "utf8");
  if (!html.includes("__ALBUM_DATA__")) throw new Error(name + " 缺少 __ALBUM_DATA__ 标记");
  html = html.replaceAll("__ALBUM_DATA__", inline);
await writeFile(join(root, name), html);
}
await writeFile(join(root, "photos.json"), JSON.stringify(data, null, 2) + "\n");
const compiledCount = Object.values(compiled.assets || {}).filter((x) => x.kind !== "native" && x.kind !== "native-svg").length;
console.log("build ok ->", pages.join(", "), `+ assets/ + photos.json（媒体编译 ${compiledCount} 项）`);
