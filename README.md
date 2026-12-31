# 相簿（album）

一个零框架、零 npm 依赖的静态相簿站，与博客同一套设计语言（米白纸面 + 液态玻璃 + 全站衬线字）。

## 目录结构

```
album/
├─ index.html / collection.html / album.html / 404.html   ← 构建产物（勿手改）
├─ photos.json                                       ← 构建产物（数据副本）
├─ assets/                                           ← 构建产物（style.css / app.js / fonts/ / photos/ / compiled/）
├─ src/                                              ← ★ 手写源，只改这里
│  ├─ index.html  collection.html  album.html  404.html
│  ├─ photos.json        相簿数据（站点信息 + 相册 + 照片）
│  ├─ updates.json       「更新信息」面板数据（最新在前）
│  └─ assets/            style.css  app.js  fonts/  photos/  covers/
└─ tools/
   ├─ import_albums.py   从「照片专辑」导入原片、EXIF 拍摄时间与 1:1 封面
   ├─ build.mjs           构建入口（媒体编译 + 数据内联）
   ├─ compile_media.py    多格式图片 / 实况照片编译器
   └─ requirements.txt    Python 依赖
```

## 数据格式（src/photos.json）

- `site.title` 站名（封面大标题）｜`site.author` 署名｜`site.avatar` 头像 URL｜`site.subtitle` 预留
- `site.greetings` 封面问候语数组（每 7 秒轮换，至少两条才会转）
- `site.links` `[{label, url}]`：抽屉「更多」链接 + 集合页底部「前往博客」卡片（找 label 含「博客」的条目）
- `albums[]` 相册数组，按拍摄时刻倒序展示：
  - `slug` 地址栏参数（album.html?slug=…）｜`title` 标题｜`date` YYYY-MM-DD｜`takenAt` 带时区的拍摄时刻（只知日期时可为 YYYY-MM-DD）
  - `cover` 封面图（可空）｜`desc` 相册页导语（可空）
  - `photos[]` `{src, caption, date, takenAt, original}`；照片文件放 `src/assets/photos/<slug>/`，`src` 与 `original` 都写相对 `src/` 的原片路径，caption 留空则不显示额外文字
  - 实况照片不需要额外字段：与照片同名的 MOV/MP4、Android 内嵌 Motion Photo 或 `.livp` 包会被编译器自动识别并附加实况信息（编译清单里的 `live.video` / `live.poster`）
  - `thumb` 是构建时自动写入的 640 px 网格缩略图，首页/集合/抽屉/相册瀑布流优先用它；`full` 是构建时自动写入的高清灯箱地址，不要手写。灯箱用 `full || src`，`original` 是原片下载入口（三者均由构建生成，不要手写）

### 从「照片专辑」导入新批次

1. 把原片按相册放进项目根目录的 `照片专辑/<相册名>/`。实况照片的原片与配对视频放在同一文件夹、保持同名（例如 `IMG_0001.HEIC` + `IMG_0001.MOV`）。
2. 新相册名先在 `tools/import_albums.py` 的 `SLUGS` 里配置地址栏 slug；需要指定某一相册的封面原片时更新 `COVER_FILES`；如需在集合页的专辑名右侧显示站外「访问博客」按钮，可在同一文件的 `ALBUM_LINKS` 里按相册目录名配置 `{"label": "访问博客", "url": "https://…/"}`（可选）。如果相册里的原片没有 EXIF 拍摄时间（例如微信导出），还要在同一文件的 `ALBUM_DATES` 里按相册目录名填写实际拍摄日期（YYYY-MM-DD），不要用上传时间推断。
3. 运行导入，再构建：

   ```powershell
   python -X utf8 tools/import_albums.py
   node tools/build.mjs
   ```

导入脚本只从 EXIF 读取拍摄时间：`DateTimeOriginal` 优先，带 `OffsetTimeOriginal` 时区。它不会把文件名中的时间或文件修改时间当作拍摄时间：缺少 EXIF 时，必须由 `ALBUM_DATES` 为该相册声明实际拍摄日期；此时照片的 `date` 与 `takenAt` 只记录日期（YYYY-MM-DD），不伪造时分。微信导出文件名中的时间实际是上传/导出时刻，只用来在同一相册内保持导出顺序。没有 EXIF 且未声明日期的相册会直接报错。脚本总体上按拍摄时刻新→旧排序照片与相册（同一手动日期的照片保持导出顺序）、原样复制原片和同名实况视频、清空 caption，并为 `COVER_FILES` 指定的原片做居中 1:1 裁剪，输出 `src/assets/covers/<slug>.webp`（1600×1600）。导入会重建 `src/assets/photos/` 与 `src/assets/covers/`，所以不要在脚本管理的这两个目录里手工留文件。运行时会打印实况配对数；构建日志和清单里的实况数量也应一致。`ALBUM_LINKS` 会写入 `src/photos.json` 的 `link` 字段；构建后集合页在对应专辑标题右侧渲染新标签页打开的外链按钮，不配置则不显示。

**本批实况现状**：目前「照片专辑」共 6 册 22 张（清河坊 5 / 校园 3 / 茅家埠 4 / 苏州_HOME 2 / 来自 zczzzzz 2 / AppleWallpaper 6），全部为单帧。同目录及整个项目都没有同名 MOV/MP4，源图内也没有内嵌视频轨或 Android Motion Photo 信息（清河坊这 5 张是微信导出的纯 JPEG：文件以 FFD9 结束，没有内嵌 MP4 或动态 XMP），因此现在不会出现「实况照片」按钮，这属于源文件缺少动态片段而不是页面隐藏。补放同名配对视频或带动态片段的原片后重新运行上面两条命令即可；没有视频时不会伪造实况或显示空按钮。

## 构建与预览

```powershell
python -m pip install -r tools/requirements.txt   # 首次安装 Python 依赖
node tools/build.mjs                              # src → 根目录
```

构建会复制 `src/assets/`、清理并重建 `assets/compiled/`、调用 `tools/compile_media.py`，再把编译后的地址和实况信息写进根目录 HTML 的内联数据及 `photos.json`。`src/photos.json` 与原始照片不会被改写；不要手改根目录的构建产物。

## 更新信息（每次提交必写）

「更多 → 更新信息」面板的数据在 `src/updates.json`：数组，最新在前，每天一条 `{date, title, text}`。`text` 用一段话概括当天全部变化，长度不限；构建时会校验日期唯一，并把数据内联到四个页面。

**规则：每次 `git commit` 前，把当天的改动写进 `src/updates.json` 今天的日总结**（已有当天条目就直接合并重写，不在同一天新增第二条）；写中文，提交信息用英文短句。然后 `node tools/build.mjs` → `git add -A` → `git commit` → `git push`。只改内部、没有可见变化的改动也写进当天这一段。

站点图标（浏览器标签页 / 主屏幕）由 `src/assets/avatar.jpg` 生成：`python tools/make_favicons.py` 会写入 `src/assets/icons/`（ICO、16/32 PNG、180 Apple Touch、192/512 与 maskable PNG），并更新 `src/site.webmanifest` 引用的图片；换头像后重新运行再构建即可。构建会把 `src/site.webmanifest` 与多尺寸 `favicon.ico` 同步到根目录，四个页面的 `<head>` 已统一声明这些图标。 标签页图标与清单的 `any` 图标沿用封面头像的 24% 圆角（透明角）；Apple Touch 与 maskable 保持不透明满幅，由系统裁形。

本地预览：任意静态服务器指向根目录即可；直接指向 `src/` 也能预览（数据走 fetch 兜底），但 `src/` 里没有衍生文件，无法预览需构建期转换的格式。

### 内置媒体编译器

- **原生直用**：JPEG / JPG、PNG、GIF、WebP、AVIF、SVG、APNG。
- **构建期转 WebP**：TIFF / TIF、BMP、JFIF、HEIC / HEIF（含 HEICS / HEIFS / HIF）；保留 EXIF 方向与透明通道。2400 px 预览写入 `src`，另为光栅静态照片（编译图，以及原生 JPG / PNG / WebP / AVIF；GIF / SVG / APNG 除外）生成 640 px 的 `<stem>-thumb.webp` 写入 `thumb`，首页/集合/抽屉/瀑布流只拉小图。原图更大时另存同目录 `<stem>-full.webp` 全尺寸高清档（quality 95）供灯箱使用，避免把 4000 px 以上的原片压到 2400 px。
- **矢量与文档渲染首张为 WebP**：AI、EPS / EPSF、PDF。PDF 兼容的 AI 由 PyMuPDF 渲染，旧版 PostScript AI 与 EPS 由 Ghostscript 渲染。
- **实况照片**：Apple 同名成对照片（HEIC / JPG / PNG）+ MOV / MP4 / M4V；Android 内嵌在 JPEG / HEIC 里的 Motion Photo；Apple `.livp` 实况包（ZIP 内的静态图 + 视频）。提取的视频会转成浏览器直接播放的 H.264/AAC MP4（源有音轨则保留），灯箱用静态海报展示，并出现「实况照片」按钮；非实况照片不显示该按钮。
- `.livp` 只有静态图（ZIP 中没有视频或根本不是 ZIP 包）时也会按普通图片显示。素材须位于 `src/` 内，引用路径写相对 `src/` 的路径。

构建依赖：Python 3.10+（依赖见 `tools/requirements.txt`）；实况转码需要 PATH 中的 `ffmpeg` 与 `ffprobe`（含 libx264 / AAC）；EPS 与旧版 AI 需要 Ghostscript（PATH 中的 `gs` / `gswin64c`，也会自动查找 TeX Live 内置版本）。可用 `ALBUM_PYTHON`、`ALBUM_FFMPEG`、`ALBUM_FFPROBE`、`ALBUM_GHOSTSCRIPT` 环境变量指定对应程序。

想单独查看编译结果，可运行 `python -X utf8 tools/compile_media.py --src src --out assets/compiled`：stdout 是 JSON 清单，进度和错误写 stderr；正常发布只用 `node tools/build.mjs`。

## 已搭好的框架板块

- **全局**：FAB 悬浮钮（首页 = 菜单 + 设置；集合页 = 首页 + 设置；相册页 = 设置；左右两钮以同一条边距镜像对齐）· 左侧「相册集合」抽屉（年 → 月 → 当月照片小图三级折叠，默认全部折叠 + 更多链接）· 底部设置面板两档（短卡 = 主题 自动/浅/深 + 减少动效；滚轮/上滑展开长卡 = 图片大小 72–160px + 排版宽度 640–1680px 滑条；弹窗使用专用高对比奶油/深色磨砂底与墨色）· 页面转场遮罩 · 404 页
- **首页**：封面态（标题居中 + 光晕问候语轮换；滚轮下滑 / 上滑手势进入列表）↔ 列表态（全站照片按拍摄时刻新→旧排序的满屏平铺网格，点击打开灯箱）
- **集合页**：年 → 月两级折叠缩略图（默认全部折叠，点击逐级展开；从抽屉月份缩略图跳转时仅展开对应年、月；一行 6 / 4 / 3 格）· 专辑目录（封面 + 名称）· 底部「前往博客」卡片
- **相册页**：磨砂顶栏（返回 + 标题/日期）· 相册头 · 瀑布流（桌面 3 列 / 窄屏 2 列）· 灯箱（左右翻页 · 键盘 ←/→/Esc · 触摸滑动 · 计数图注 · 全尺寸高清载入 · 下载原片 · 有配对视频时显示实况照片开关）
- **基建**：数据内联 + fetch 三次重试兜底 · 图片加载失败自动退避重试（最多 4 次，灯箱换图时重置）· 骨架屏 · 亮/暗双主题 · prefers-reduced-motion 与手动动效开关降级 · 无关于页

## 待安排板块（下一步填充）

1. 未指定 `COVER_FILES` 的相册自动选封面规则
2. 相册页顶栏滚动停靠动画（下滑隐藏 / 上滑浮出）
3. 设置面板 detent 拖拽手势（短卡 ↔ 长卡；目前只有滚轮/触摸上滑）
4. 灯箱增强：双指缩放、长按保存、邻图预加载
5. 相册标签 / 年份筛选、星标收藏视图
6. 问候语文案与按日期问候策略

## 发布到 GitHub Pages

线上地址（仓库名 `Chimven-album`）：<https://chimven.github.io/Chimven-album/>

首次发布：

1. 在 GitHub 创建公开空仓库 `Chimven/Chimven-album`（不要勾选添加 README、.gitignore 或 License）。
2. 在本目录添加远程并推送 `main`：

   ```powershell
   git remote add origin https://github.com/Chimven/Chimven-album.git
   git push -u origin main
   ```

3. 打开仓库的 **Settings → Pages → Build and deployment**：Source 选 **Deploy from a branch**，Branch 选 **main**，目录选 **/(root)**，点 **Save**。
4. 等 Pages 构建完成（约 1–3 分钟）后访问 <https://chimven.github.io/Chimven-album/>。

之后每次更新：运行 `node tools/build.mjs` 重新构建，再 `git add -A`、`git commit`、`git push`，Pages 会自动部署最新提交。站点按项目子路径使用相对资源，不需要改任何根路径；不要手改根目录构建产物。公开仓库会包含原片与 `src/` 源文件，提交前请确认这些照片可以公开。
