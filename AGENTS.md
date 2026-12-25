# 相簿 · 工作约定

- 手写源只在 `src/`；根目录 HTML / `assets/` / `photos.json` 是 `node tools/build.mjs` 的构建产物，勿手改。
- **每次提交前，先在 `src/updates.json` 顶部添加一条简短更新**（`{date, title, text}`，最新在前），然后 `node tools/build.mjs`，再 `git add -A && git commit -m "<English summary>" && git push`。写完更新再推送，不能只推代码。
- 更新写用户能感知的主要优化 / 更新（一句话，中文），日期用当天 `YYYY-MM-DD`；提交信息用英文短句。
- 发布沿用 `.verify/publish-via-cred5.py`（Windows 凭据 GH_TOKEN → GitHub API 更新 main）；线上 Pages 有缓存，需轮询线上核对。
