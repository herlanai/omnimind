# omnimind

omnimind 是本机创作工作台。项目下可以保存 Markdown 文章、演示文稿，以及与本地 CLI 智能体的对话和修改记录。

## 首版功能

- 项目与作品。新建项目，创建文章和演示文稿，并按标题、正文或项目名搜索。编辑会自动保存。
- Markdown。使用富文本工具栏或 Markdown 源码编辑，支持六级标题、删除线、高亮、任务清单、可编辑表格、引用、代码、链接和 URL 图片。支持粘贴 Markdown、查找替换和文章目录。行内公式用 `$…$`，独立公式用 `$$…$$`，可在工具栏插入、预览并点击编辑。Markdown 导出保留 LaTeX 源码，HTML 导出使用 MathML。
- 创作助手。自动检测 Codex、Claude Code、CodeBuddy CLI 和 Pi。在 CLI 完成登录后，即可流式对话、生成全文或选区改写、修改当前幻灯片。回复和改写预览支持 Markdown 排版。确认应用前可以预览原文与修改稿。待应用的改写会检查原文是否仍然匹配。
- 公众号。支持复制带内联样式的 HTML、导出独立 HTML 或 Markdown。复制后在微信公众号后台粘贴，平台可能调整样式或要求重新上传图片。导出时可选择公众号版式，本地正文图片与封面会嵌入 HTML。
- 演示文稿。逐页编辑封面、正文和引用版式，预览并导出可编辑的 16:9 PowerPoint 文件。

桌面版把作品、版本历史和 AI 对话存放在 `~/Library/Application Support/omnimind/workspace.sqlite`。首次打开新版时会导入同目录的旧 `workspace.json`，原文件保留。本地 CLI 根据自身账号配置连接模型服务，作品文本和相关对话会作为上下文提交。首版打包并验证的目标是 macOS Apple Silicon。

## 开发与打包

需要 Go 1.26.6+、Node.js 24+、macOS 与 Xcode Command Line Tools。OmniGo 依赖固定为 v0.1.19。TanStack Start 构建静态 SPA，OmniGo 的 WebView 和 OmniWeb 承载页面及 Go 服务。发布包运行时无需 Node.js，CLI 智能体按需单独安装。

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

## 参考与示例素材

项目导航和本地 CLI 选择参考 [Orca](https://github.com/stablyai/orca)。文章与对话联动、先审阅再应用的流程参考 [YouMind](https://youmind.com/features)。桌面宿主使用 [OmniGo](https://github.com/herlanai/omnigo)，前端使用 [TanStack Start SPA](https://tanstack.com/start/latest/docs/framework/react/guide/spa-mode) 和 [OpenVibeKit RanyeUI](https://github.com/herlanai/openvibekit/tree/main/RanyeUI)。RanyeUI 使用随代码保存的 npm 安装包，独立检出后即可安装。

[示例文章封面](ui/public/editorial-cover.jpg)由内置 ImageGen 生成。提示词如下。

> Use case: photorealistic-natural. An original wide editorial photo for a Chinese essay about taking back one's attention. A quiet, sunlit terracotta-colored reading nook: angled late-afternoon sunlight entering from the upper right, casting a hard-edged window shadow on a dark brick-red plaster wall, a low wooden table with an open ivory notebook and a warm cream ceramic coffee cup, and a very small vase with a sculptural twig. Intimate architectural photography, natural materials, matte film grain, palette of burnt orange, oxide red and umber. Off-center composition, cover-photo crop 3:1, subjects within the middle vertical third, no typography, no people, no borders.

## 项目素材库

项目侧栏可导入本地图片、接受拖放，或从公网图片网址复制一份到本机。文章编辑器的「插入 → 插入图片」可复用项目素材。Mac 上可从「导入 Markdown」选择文件，也可以在 Finder 中使用「打开方式 → omnimind」。导入会复制 Markdown，以及能读取的同目录或子目录图片，并将文中的图片地址改为本地素材地址。无法读取的引用会在导入后提示。
