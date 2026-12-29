# omnimind

omnimind 是本机创作工作台。项目下可以保存 Markdown 文章、演示文稿，以及由 [OmniX](https://github.com/herlanai/omnix) 驱动的对话和修改记录。

## 工作台

- 项目与作品。新建项目，创建文章和演示文稿，并按标题、正文或项目名搜索。编辑会自动保存。
- 在左侧项目列表右键点击文章或演示文稿，选择「删除」。请根据名称、项目和列表位置确认目标。确认后会永久删除该作品、历史版本和 AI 对话，保留项目和素材库。正在运行 AI 任务的作品需要先停止任务或等待完成。
- Markdown。使用富文本工具栏或 Markdown 源码编辑，支持六级标题、删除线、高亮、任务清单、可编辑表格、引用、代码、链接和 URL 图片。支持粘贴 Markdown、查找替换和文章目录。行内公式用 `$…$`，独立公式用 `$$…$$`，可在工具栏插入、预览并点击编辑。Markdown 导出保留 LaTeX 源码，HTML 导出使用 MathML。
- 创作助手。通过 OmniX 进行流式问答、全文或选区改写、单页或整份 PPT 编辑、附件分析和图片生成。创作模式实时预览并自动应用改写，已有修改冲突时保留待确认版本。问答模式保留原文。生图模式将生成结果加入项目素材库并插入作品。
- 公众号。可选择 10 种预设排版，或用 AI 重新设计版式。支持预览点按、横滑或静态版式，复制正文、标题、摘要，或导出独立 HTML 和 Markdown。
- 演示文稿。逐页编辑封面、正文和引用版式，预览并导出可编辑的 16:9 PowerPoint 文件。

桌面版把作品、版本历史和 AI 对话存放在 `~/Library/Application Support/omnimind/workspace.sqlite`。素材库使用同目录下独立的 `media.sqlite`，保存项目与图片的关联、移除记录、图片属性和文字索引。图片文件仍在 `generated-media/`。

首次打开 0.3.5 或更新版本时自动迁移旧版素材表，核对数据后才从工作区移除旧表。如果检测到冲突，迁移会回滚。升级后的数据库无法由 0.3.4 读取。如需保留回退能力，请在升级前退出应用并备份整个数据目录。更早版本的 `workspace.json` 会在初次建库时导入，原文件保留。

## 模型设置

在左下角「智能体设置」或输入框下方的模型名称中打开设置。AI 功能使用内嵌 OmniX v0.1.8 的 Agent、流式 DeepSeek 适配器和方舟图片生成适配器。无需另装 CLI。

- 文字与视觉默认使用 [deepseek-flash](https://api-docs.deepseek.com/quick_start/pricing/)。填写 API Key，也可自定义模型 ID、推理强度和兼容服务的 Base URL。服务需支持带 [DONE] 结束标记的 Chat Completions 事件流，识图需支持多模态输入。允许 HTTPS 和本机 HTTP。
- 图片生成需单独配置方舟 API Key、Seedream 模型或接入点 ID 及完整接口地址。图片服务需要返回公网可下载的图片 URL。带附件或网页引用生图时，文字模型会先提炼提示词。
- 默认地址也可分别读取应用进程的 `DEEPSEEK_API_KEY` 和 `ARK_API_KEY`。在界面输入的密钥以明文存放在工作区的 `omnix.json`，文件权限为 0600。留空保留已保存的密钥，点「移除密钥」后保存即可清除。切换服务地址时不沿用旧密钥。不要分享配置文件。
- 发送请求会将相关作品、最近对话、网页引用和附件发送到所选服务。提示中提到「素材库」时，OmniX 可调用只读工具获取当前项目最近 40 张图片的名称和本地引用。

## 互动公众号文章

打开文章的「导出」窗口，点击「AI 重新排版」即可在右侧预览新方案。也可以先输入风格要求，例如「墨绿杂志风，标题居中」。OmniX 会将标题、最多 1800 字的正文摘样、当前版式和风格要求发给设置中的文字模型。生成结果只影响导出样式，正文和图片保持原样。取消或失败时保留当前方案。

版式菜单可切换预设和这篇文章最近的 5 套 AI 方案。方案和选择保存在本机 WebView 的本地存储中。复制公众号排版和保存 HTML 都会使用选中的方案，Markdown 仍保留原始内容。

在「插入 → 互动问答」中填写问题和答案，或让创作助手为正文加入互动问答。问答以普通 Markdown 引用保存，问题和答案分两段写。

```markdown
> 问：如何给自己留出清晨的十分钟？
>
> 答：先拉开窗帘，烧一壶水，把手机留在卧室。
```

打开「导出」即可试用导读卡片和问答。连续独立的图片会自动组成横滑图册。点按版使用 SVG 动画，横滑版使用横向滚动。复制到公众号的内容不带网页脚本。如果缺图，先把原图按顺序插入公众号草稿，再复制这些图片到「微信配图」中绑定并重新复制排版。保存草稿后请用手机微信预览。平台可能过滤互动样式，此时可切换静态版。

「保存交互式 HTML」生成可独立阅读的文件，支持目录、章节折叠、图片放大、重置互动和重新复制公众号排版。封面与本地素材自动内嵌，外链图片需要联网。选择静态版则生成不含交互脚本的 HTML。

## 开发与打包

需要 Go 1.26.6+、Node.js 24+、macOS 与 Xcode Command Line Tools。OmniGo 依赖固定为 v0.1.20。TanStack Start 构建静态 SPA，OmniGo 的 WebView 和 OmniWeb 承载页面及 Go 服务。发布包运行时无需 Node.js。

```sh
npm --prefix ui ci
npm run build
npm start
```

`npm run preview` 在本机浏览器提供预览，使用单独的工作区。也可以先启动它，再运行 `npm --prefix ui run dev` 进行前端热更新。构建中的静态预渲染需要访问本机回环地址。

```sh
npm run package
npm run package:dmg
```

生成的 `.app`、ZIP 和 DMG 位于 `build/`。默认使用本地临时签名。设置 `OMNIMIND_SIGN_IDENTITY` 可指定签名身份。发布到其他 Mac 前可另行完成 Developer ID 签名和 Apple 公证。

制作 DMG 需要 Python 3.11+。首次运行 `npm run package:dmg` 会在 `build/package-env/` 中安装锁定版本的打包依赖。[安装窗口](scripts/installer.swift) 生成普通屏和 Retina 背景及图标坐标，[打包脚本](scripts/dmg.py) 将布局写入 Finder 并在只读挂载后核验。可打开 `build/omnimind-<版本>-installer.png` 预览布局。实际图标和名称由 Finder 显示。

标题栏和 macOS 图标共用 [磨砂玻璃图标原稿](assets/omnimind.png)。更新原稿后，检查 `scripts/icon.swift` 里的图形边界，运行 `swift scripts/icon.swift ui/public/omnimind-icon.png --web` 更新界面图标。打包时脚本会为 Dock 留出边距并生成多尺寸的 `AppIcon.icns`。

## 参考与示例素材

项目导航参考 [Orca](https://github.com/stablyai/orca)。文章与对话联动、先审阅再应用的流程参考 [YouMind](https://youmind.com/features)。桌面宿主使用 [OmniGo](https://github.com/herlanai/omnigo)，前端使用 [TanStack Start SPA](https://tanstack.com/start/latest/docs/framework/react/guide/spa-mode) 和 [Liquid UI Kit](https://liquiduikit.com) 的磨砂主题。组件库随代码保存于 `ui/vendor`，可独立安装。交互式排版参考 Liquid UI Kit 和 [OpenVibeUI](https://openvibeui.com/ceraui) 的公众号文章。

运行 `go test ./...` 检查 OmniX 和工作区，模型服务使用本机测试替身。运行 `node --test ui/tests/*.test.mjs` 检查公众号排版和 AI 版式校验。安装 Playwright 后可运行 `node ui/tests/article-layout.browser.cjs` 和 `node ui/tests/article-reader.browser.cjs` 验证预览、导出、互动与富文本复制。环境变量 `CHROME_PATH` 可指定 Chrome 程序路径。

运行 `npm run build` 后，依次运行 `node ui/tests/media-gallery.browser.cjs`、`node ui/tests/media-insert.browser.cjs`、`node ui/tests/media-search.browser.cjs` 和 `node ui/tests/media-index.browser.cjs`。浏览器测试分别检查素材操作、文章和 PPT 定位插图、跨项目搜索和使用真实 macOS Vision 的索引流程。每次测试都会在本机 7331 端口启动临时工作区，也可用 `OMNIMIND_BINARY` 指定打包后的可执行文件。使用 `OMNIMIND_TEST_VISION=1 go test ./app` 启用 Go 端系统识别集成测试。

[示例文章封面](ui/public/editorial-cover.jpg)由内置 ImageGen 生成。提示词如下。

> Use case: photorealistic-natural. An original wide editorial photo for a Chinese essay about taking back one's attention. A quiet, sunlit terracotta-colored reading nook: angled late-afternoon sunlight entering from the upper right, casting a hard-edged window shadow on a dark brick-red plaster wall, a low wooden table with an open ivory notebook and a warm cream ceramic coffee cup, and a very small vase with a sculptural twig. Intimate architectural photography, natural materials, matte film grain, palette of burnt orange, oxide red and umber. Off-center composition, cover-photo crop 3:1, subjects within the middle vertical third, no typography, no people, no borders.

## 项目素材库

点击侧栏「项目素材库」右侧的「＋」，可批量选择本地图片或输入公网图片网址。也可以直接拖入图片。侧栏和文章的插入图片窗口都可以切换「当前项目」与「全部素材」。多个项目共用同一图片地址时，全部素材只展示一次。

两个视图都支持按文件名、项目名、图中文字、主要颜色、格式、方向及像素尺寸搜索。点击搜索框右侧的筛选图标可选颜色、格式和方向，多个条件用空格分隔。例如 `蓝色 PNG 横图`、`音乐节 1680×920`。点击大图下方的信息按钮可查看所属项目、颜色和识别文字。

旧素材在首次启动时后台补建索引，新增图片自动加入队列。PNG 和 JPEG 使用 macOS Vision 在本机识别简体中文、繁体中文和英文。SVG 读取文本节点、颜色属性和视图尺寸。新导入的 GIF 和 WebP 保留原始格式字段，以转存的 PNG 静态画面识别。旧版已经缩小或转换的图片按本机现存文件索引。识别失败仍可按已提取的图片属性搜索，重启后会重试。

- 单击缩略图查看大图，点击大图可以缩放，按左右方向键切换，按 Esc 关闭。
- 将缩略图拖到文章正文或 PPT 画布，松开鼠标即可插入。文章和幻灯片的 Markdown 正文都支持按放手位置插入图片语法。
- 也可以先定位，再双击缩略图、使用右键菜单或大图下方的「插入文章」「插入 PPT」。正文会在光标处或所选文字之后插入，未放置光标时追加到末尾。
- 在 PPT 画布上先单击放图的位置，再插入素材。没有指定位置时，图片会放在当前页中央附近。插入后可以移动、缩放或删除图片。工具栏「图片」支持从素材库选择、上传文件和输入网址。
- 预览时不会修改作品。在「全部素材」中右键删除共用图片时，可指定要移除的项目。磁盘图片、其他项目、已有作品和历史版本都保留。需要时可以再次导入。

Mac 上可从「导入 Markdown」选择文件，也可以在 Finder 中使用「打开方式 → omnimind」。导入会复制 Markdown，以及能读取的同目录或子目录图片，并将文中的图片地址改为本地素材地址。无法读取的引用会在导入后提示。
