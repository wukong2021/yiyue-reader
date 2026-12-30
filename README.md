# 梅笺 · 给丽梅的私人书房

基于 [lx102911/yiyue-reader](https://github.com/lx102911/yiyue-reader) fork 改造的纯前端小说阅读器。直接从 GitHub 私有仓库读取 TXT / EPUB / Markdown，文件不经过任何自建服务器。

在线使用：<https://wukong2021.github.io/yiyue-reader/?v=20261231n>

> 微信内置浏览器会缓存旧页面；如果看到旧版，请使用上面的带版本链接重新打开。

## 功能

- 输入阅读凭证和反馈凭证后连接私有书库，按 `books/<书名>/` 分组书架
- 打开阅读器或圈注回执页时先显示加载画面，等凭证校验和首轮数据读取完成后再显示登录框或内容；已保存凭证的用户不会先看到登录框
- 每位读者一套独立凭证；匿名读者 ID 取阅读凭证的 SHA-256 哈希前 12 位，链接里不放姓名
- 登录时校验阅读凭证与反馈凭证是否属于回执页登记过的同一对，不配对会被拒绝
- 登录页和默认书房文案保持中性；在回执页开启“专属书房”的读者，登录后显示“给{备注名}的私人书房”，其他读者始终看到中性书房
- 两个凭证只需输入一次，会同时保存在 localStorage、Cookie、IndexedDB，尽量降低手机浏览器清缓存导致重新输入的概率
- 点击左侧书名只展开 / 收起目录，不切换当前阅读内容
- 每本书单独记忆章节显示顺序；书名同一行有“正序 / 逆序”切换按钮，切换只影响左侧目录，不影响实际阅读顺序
- 目录第一项固定为 `作品大纲`；点它开始阅读
- 章节按需加载：点哪章只下载哪章，不等待整本书
- 浏览器 IndexedDB 缓存：读过的章节再次打开直接显示，云端更新后按文件 SHA 自动刷新
- 在后台预取上一章和下一章，跨文件连续阅读
- 纯前端解析 TXT（UTF-8 / GB18030 / Big5 / Shift-JIS）、EPUB（浏览器内解压）与 MD / Markdown（零后端）
- MD 每个文件一章：隐藏文件开头的 YAML 元信息，读取其中的 `volume`、`num`、`title`，目录和章节标题显示为“第01卷 第01章 章节名”；正文按原样显示，不误删 `****`、`***` 等原文符号
- 全文搜索（搜索时按需加载并缓存其余章节）
- 字号、行距、淡梅 / 日间 / 护眼 / 夜间主题
- 手机端固定顶部“书名 / 当前章节”栏，右下角常驻“目录”按钮
- 阅读区禁止选择、复制、剪切、拖拽和长按菜单
- 长按句子（电脑上也可在句子上点右键）可单选 5 个问题标签（读着费劲 / 说法奇怪 / 前后矛盾 / 重复啰嗦 / 力度不够），也可以不选标签、只写句级评语；点已选标签可取消；每个标签旁有一行共识说明；章尾有“写本章评语”入口；读者端不再有“改法已定”
- 圈注和评语先保存在本地，切换章节时批量同步到私有反馈仓库 `my-novel-feedback`；“改法已定”是作者专属状态：作者可在阅读器的句子反馈面板里标记/取消，也可在回执后台设置；普通读者看不到；正文和“共读”里只给作者展示，不计入读者贡献；处理状态与读者意见使用同一套四种状态，存放在作者状态文件中
- 圈注带上章节文件的 SHA，云端按“读者 / 书 / 章 / 章节版本”分文件存放；章节重新上传后，旧版本圈注自动进入历史，读者打开新版章节后不再显示或上传旧版本圈注
- 页面回到前台、窗口获得焦点、打开章节或圈注面板前会检查章节 SHA；发现新版本后自动加载，未同步的旧版本圈注和章评语按原句唯一匹配迁移到新版本，匹配不到或匹配多处则保留在旧版本历史并提示；“改法已定”按同一规则迁移
- 同一版本同步前会先读取云端记录并合并，遇到 409 冲突自动重试；同步失败会提示并定时重试，上传期间继续产生的本地修改会保留到下一次同步
- 圈注反馈使用原文件信息定位（`chapterFile`、`chapterPath` 保留原文件名和路径），另存带卷号的显示标题供回执页阅读
- 独立的私有圈注回执页 `feedback.html`，需回执查看凭证；顶部四个模块：**按书审阅**（默认，含作者“改法已定”与采纳状态设置）、**按读者**（只读画像）、**读者管理**（登记、角色、凭证、专属书房、迁移、停用）、**统计大屏**（贡献与改版进度）；支持 `#review`、`#readers`、`#manage`、`#stats` 直达
- 审稿包：按章节生成，可勾选多章合并为 Markdown；**只包含当前版本中仍为“待处理”的读者意见、章级评语和改法已定项**（已采纳 / 部分采纳 / 未采纳不进包）；顶部有“改法已定清单”；包含标签语义表、给 DSH 的人工审稿说明、句级意见与评语、章级评语、作者“改法已定”标记，末尾附处理记录模板 JSON；可一键复制或下载 `.md`，可选是否显示读者备注名；不含历史版本和章节正文
- 人工审稿经验：人工审稿技能会把作者确认的修改记入本地 `review-experience/<书名>/sessions/`，并自动把采纳记录与改法已定处理状态写入反馈仓库（无需手动导入）；独立技能 `review-retrospective` 可生成详细复盘和给毛颖的写作交接单，默认不自动修改毛颖 `style.md`
- 贡献与采纳：作者角色（`role=author`）在阅读器看到“共读”全部贡献，普通读者看到“我的贡献”只看自己；按全部版本、按句合并统计，章级评语单独计数；采纳状态为已采纳 / 部分采纳 / 未采纳 / 待处理，由作者确认后记录；页面显示“所在章节已更新”，不把章节更新直接说成采纳
- 回执页登记新读者时可按备注名生成带名字的 GitHub 凭证链接；登记成功后两枚读者凭证明文保存在独立私有凭证库 `my-novel-vault`，读者卡片可显示/复制
- 听书：当前使用设备自带中文语音（`TTS_CONFIG.workerUrl` 留空）；逐句朗读、当前句高亮、点句起读、单按钮“▶ 听书 / ■ 停止”、停止记住位置、再点继续；**本章播完即停，不自动进入下一章**。Edge TTS 高音质优先与失败降级代码保留但未启用，后续需要时再配置 Worker
- 打开章节后才显示底部悬浮的“目录 / 听书”按钮；向下滚动时两者一起隐藏，向上滚动、点击正文或播放听书时一起重新显示
- 响应式布局，手机与鸿蒙浏览器可直接阅读

## 云端书库结构

```text
my-novel/
  books/
    <实际书名>/
      作品大纲.txt
      第01章_xxx.txt
      第02章_xxx.txt
      v01-c001.md
      v01-c002.md
      chapters.json        （MD 章节索引，由发布脚本生成）
      ...
```

渠道只存在于本地发布目录（如 `novel/exports/migu/<书名>/`），不进入云端路径。

## 读者使用

1. 打开在线地址。
2. 首次进入输入发布者提供的阅读凭证和反馈凭证。
3. 点击左侧书名展开目录，点击 `作品大纲` 开始阅读，或直接选择章节。

两个凭证都只保存在当前浏览器。

读者需要先在回执页登记自己的两枚凭证，才能登录阅读器。

## 听书配置

当前线上听书使用系统语音，`TTS_CONFIG.workerUrl` 保持为空。以后要启用高音质听书时，Worker 地址、音色优先级和重试参数都在 `app.js` 顶部的 `TTS_CONFIG` 常量里：

- `workerUrl`：填自己的 Cloudflare Worker 地址（末尾不要加 `/`）；留空时自动跳过 Edge TTS，只使用系统语音。
- `voices`：默认按 `zh-CN-XiaoxiaoNeural`（晓晓）→ `zh-CN-YunxiNeural`（云希）→ `zh-CN-YunyangNeural`（云扬）依次尝试。
- 其余常量包括 `timeoutMs`、`retryCount`、`retryDelayMs`、`retryJitterMs`、`prefetchAhead`、`maxChars`（每段最多 2000 字）。

Worker 的完整代码和部署步骤另行交付（`yiyue-reader-worker`，不随阅读器仓库发布）。Worker 只把文本转成音频返回，不保存文本。

## 反馈仓库结构

```text
my-novel-feedback/
  readers.json
  versions.json
  annotations/
    <匿名读者ID>/
      <书名>/
        <章节文件名>-<短哈希>/
          <章节SHA>.json
```

`readers.json` 保存匿名读者 ID、阅读凭证哈希、反馈凭证哈希、备注名、是否开启专属书房和停用状态，不保存原始凭证。`versions.json` 保存每本书每个文件的当前章节 SHA 和更新时间，由发布脚本在重新上传时写入。反馈文件内的 `chapterFile`、`chapterPath` 始终是原文件信息，`chapterTitle` 是带卷号的显示标题；新格式还带 `chapterSha`。旧格式文件仍可兼容读取。

## 读者凭证库

```text
my-novel-vault/
  readers-tokens.json
```

- 私有仓库，只给发布者自己的回执查看凭证访问；读者凭证没有这个仓库的权限。
- 按匿名读者 ID 明文保存备注名、阅读凭证、反馈凭证、登记/更新时间。
- `readers.json` 仍只保存哈希用于登录配对校验；回执页的凭证查看/复制读取这个独立凭证库。

## Token 权限

阅读凭证：在 GitHub 创建 Fine-grained personal access token：

- Repository access：Only select repositories → `my-novel`
- Repository permissions：仅 `Contents: Read-only`
- 不勾选任何写权限或账号权限

反馈凭证：单独创建 Fine-grained personal access token：

- Repository access：Only select repositories → `my-novel-feedback`
- Repository permissions：`Contents: Read and write`
- 只用于同步圈注，不接触小说仓库

两个凭证都只会发送给 `api.github.com`，不会写入页面或任何第三方服务。

回执查看凭证：只给发布者自己的 Fine-grained personal access token：

- Repository access：Only select repositories → 同时勾选 `my-novel-feedback` 和 `my-novel-vault`
- Repository permissions：两个仓库都设为 `Contents: Read and write`
- 只用于打开 `feedback.html`，不要发给读者
- 回执查看凭证只保存在浏览器 localStorage 的独立键里，不写进 `readers.json` 或凭证库

登记新读者时，表单里的“生成阅读凭证 / 生成反馈凭证”按钮会打开 GitHub 预填页面，Token 名称自动带上备注名和随机短码，例如 `my-novel-reader-作者本人-a7c3`。生成后仍需在 GitHub 页面选择对应仓库并点击 Generate token。

## 发布小说

发布者使用 DSH 技能 `publish-reader`，把本地 `novel/exports/<渠道>/<书名>/` 下的 TXT / EPUB / MD 推送到私有仓库 `my-novel`，在回执页登记每位读者的两枚凭证，再把在线地址和该读者的阅读凭证、反馈凭证发给读者。发布 MD 时脚本只读取文件开头元信息生成 `chapters.json` 章节索引，正文仍按字节原样上传。重新上传章节时，脚本同时把新版本 SHA 写入 `my-novel-feedback/versions.json`，回执页据此自动切换当前版本和历史版本。

## 说明

- 上游基础：`lx102911/yiyue-reader`（纯前端一页文本阅读器）。
- EPUB 浏览器内解压使用 [fflate](https://github.com/101arrowz/fflate)（MIT License）。
- 本仓库只包含阅读器代码，不包含任何小说正文。
