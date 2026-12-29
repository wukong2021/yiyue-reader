# 一页 · 私有云端书架

基于 [lx102911/yiyue-reader](https://github.com/lx102911/yiyue-reader) fork 改造的纯前端小说阅读器，直接从 GitHub 私有仓库读取 TXT / EPUB，文件不经过任何自建服务器。

在线使用：<https://wukong2021.github.io/yiyue-reader/>

## 功能

- 输入 Fine-grained Token 后连接私有仓库，列出仓库内全部 TXT / EPUB（支持子目录）
- 纯前端解析 TXT（UTF-8 / GB18030 / Big5 / Shift-JIS）与 EPUB（浏览器内解压，零后端）
- 自动识别章节、目录跳转、上一章 / 下一章、全文搜索
- 字号、行距、日间 / 护眼 / 夜间主题
- 记住最近阅读的书和章节（localStorage）
- 响应式布局，手机与鸿蒙浏览器可直接阅读

## 读者使用

1. 打开在线地址。
2. 首次进入输入发布者提供的只读 Token。
3. 选择一本小说即可阅读。Token 只保存在当前浏览器。

## Token 权限

在 GitHub 创建 Fine-grained personal access token：

- Repository access：Only select repositories → `my-novel`
- Repository permissions：仅 `Contents: Read-only`
- 不勾选任何写权限或账号权限

阅读器只会把 Token 发送给 `api.github.com`，不会写入页面、仓库或任何第三方服务。

## 发布小说

发布者使用 DSH 技能 `publish-reader`，把 `novel/exports/` 下的 TXT / EPUB 推送到私有仓库 `my-novel`，再把在线地址与只读 Token 发给读者。

## 说明

- 上游基础：`lx102911/yiyue-reader`（纯前端一页文本阅读器）。
- EPUB 浏览器内解压使用 [fflate](https://github.com/101arrowz/fflate)（MIT License）。
- 本仓库只包含阅读器代码，不包含任何小说正文。
