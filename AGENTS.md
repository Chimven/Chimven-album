# 相簿 · 工作约定

- 手写源只在 `src/`；根目录 HTML / `assets/` / `photos.json` 是 `node tools/build.mjs` 的构建产物，勿手改。
- **每次提交前，更新 `src/updates.json` 今天的日总结**（`{date, title, text}`，最新在前；每天只有一条，同一天再次提交时合并重写当天条目，不能新增重复日期）。`text` 只用一段中文概括当天所有变化，长度不限；然后 `node tools/build.mjs`，再 `git add -A && git commit -m "<English summary>" && git push`。写完更新再推送，不能只推代码。
- 更新聚焦用户能感知的主要优化 / 更新，日期用当天 `YYYY-MM-DD`；提交信息用英文短句。
- 发布沿用 `.verify/publish-via-cred5.py`（Windows 凭据 GH_TOKEN → GitHub API 更新 main）；线上 Pages 有缓存，需轮询线上核对。
