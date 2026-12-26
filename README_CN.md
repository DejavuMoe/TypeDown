<div align="center">
<img src="resources/icon.png" width="120" alt="TypeDown 图标">
<h1>TypeDown</h1>
<p><strong>原生、零 WebView 的跨平台 Markdown 写作编辑器，为安静写作而生。</strong></p>
<p><a href="README.md">English</a> | 简体中文</p>
<p>
<a href="https://github.com/DejavuMoe/TypeDown/releases/latest"><img src="https://img.shields.io/github/v/release/DejavuMoe/TypeDown?label=release&color=2B4C7E" alt="Release"></a>
<a href="https://github.com/DejavuMoe/TypeDown/actions/workflows/ci.yml"><img src="https://github.com/DejavuMoe/TypeDown/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2B4C7E" alt="License: MIT"></a>
<img src="https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-555" alt="Platforms">
<img src="https://img.shields.io/badge/WebView-zero-2B4C7E" alt="Zero WebView">
</p>
<img src="docs/hero-zh.png" width="860" alt="TypeDown 编辑一篇带公式、着色代码和流程图的文稿">
</div>

## 为什么是 TypeDown

- **纯原生**　三个系统都用系统控件绘制编辑器。没有 WebView、DOM、浏览器内核，也没有本地服务器。
- **体积小**　Windows 的 `TypeDown.exe` 为 31.1 MB（29.7 MiB），便携 ZIP 为 12.8 MB。
- **输入够快**　在十万词的文稿（554,111 个 UTF-16 单位）里打字，P50 为 0.171 毫秒（v0.2.0 九次中位数为 0.176 毫秒）。普通输入不重建会话，不往返全篇 Markdown，也不写盘。
- **真正的所见即所得**　标题、列表、表格、任务、公式、图表和脚注边写边排版。按 `Ctrl+/`（`⌘/`）在正文和源码之间切换，光标留在原处，直接接着写。
- **无损的 Markdown**　没改过的内容逐字写回：BOM、换行、尾部空白、围栏、列表、表格都不变。不能无损解析的语法保留为可编辑源码。
- **默认私密**　没有账号、遥测、云同步和在线字体。网络用于三件事。前两件能在「偏好设置 → 通用」里关闭：加载 `http(s)` 图片，以及把你按住 `⌘` 或 `Ctrl` 点按的链接交给系统浏览器。第三件是检查更新：不点「检查更新」（或打开默认关闭的「自动检查更新」），就不向网络要任何东西；它只从官网或 GitHub 读发布清单，签名对不上就不接受，也不发出任何关于你的信息。前两个关掉、也不检查更新，就是一个严格离线的编辑器。

## 主要功能

| | |
| --- | --- |
| **安静的窗口** | 左边是一条贯通到底的侧栏，和页面同一张纸，只隔一条细线：左上角是 `≡` 菜单，右上角是它自己的开关，下面是文件树（默认只列 Markdown 文稿和装着文稿的文件夹，也可以显示全部文件）。侧栏对干净打开的文稿保持安静，只在需要留意时于名字前显示圆点：琥珀色表示有未保存的编辑，红色表示文件被别的程序改动；收起的文件夹显示里面最要紧的一种。在当前打开的文件夹内切换离开未修改的文稿时会自动关闭其会话，草稿、文件夹外文稿与前进/后退历史仍照常保留。把文稿或文件夹拖到另一个文件夹上就能移动，也可以用「移动到…」按名字选文件夹；只移动文件，窗口底部的提示里可以撤销。收起侧栏后，开关就在 `≡` 旁边；查找用 Ctrl+F / ⌘F 或 `≡` 菜单打开，查找栏仍在页面右上角。标题栏只留文稿名（不带状态圆点）和窗口按钮：macOS 和 Windows 11 用系统的，Windows 10 和 Linux 上由 TypeDown 画一个无边框的圆角窗口，自带最小化、最大化和关闭三枚按钮，边和角都能拖动缩放。大纲的开关在右上角，大纲就从这一侧打开。看页面的几种方式（阅读、源码、专注、打字机）和偏好设置排在窗口左下角一枚小小的磨砂玻璃胶囊里，中间以细竖线分组，开启的模式按钮以柔和的圆角强调底高亮；字数是右下角一行安静的小字（专注模式里两者都隐去，指针过去才显出来）。右边的大纲隔着一条细线，用一枚柔和的圆角底标出正在读的那一节，没有标题时只淡淡地写一行「暂无大纲」；拖动它的边缘可以调整宽度，双击边缘刚好放下最长的标题，右键可只显示到某一级标题，悬停在被截断的标题上能看到全文。两边各自滑进滑出，正文跟着一起走。菜单以顺滑的合成层缩放与淡入打开，文件夹滑开，换一篇文稿时页面从它名字所在的方向过来；操作立刻生效，系统设置了减少动态效果时什么也不动。专注模式只留 `≡`，正文始终居中：宽度是窗口的一半，在 668 到 960 点之间，也可以自己选定。 |
| **阅读模式** | 按 `F7` 或点左下角的书，页面上只剩文字：没有光标、Markdown 标记和工具条，点按和打字都改不了文稿。阅读模式与源码模式互斥切换，打字机模式在两者下均自动暂停并在返回所见即所得后恢复，专注模式保持可自由组合。普通的点按就跟随链接，空格翻页，文字照样可以选中、复制和查找。重新启动后还在。 |
| **安全的 HTML** | README 里常见的 HTML（表格、居中的图片和徽章、`<details>` 折叠块、链接）在本机画成原生内容，不经 WebView，也不执行任何脚本；`<script>`、事件属性和 `javascript:` 链接一律去掉。点一下就地改源码，下方实时预览。 |
| **图表** | 内置 [pele](https://github.com/obsidianmd/pele) 就地绘制 Mermaid 与 Pele 图表，第一次出现图表时才载入。点一下图表，源码在它上方展开，图留在原来的样子，跟着你的输入更新。 |
| **公式** | TeX 公式离线排版，行内和块级都有，支持矩阵、`cases` 和 `aligned` 等环境。 |
| **目录与来回跳转** | 独占一行的 `[TOC]` 显示成可以点击的目录，文件里仍是 `[TOC]`。点大纲、目录、链接、脚注或查找之后，`Alt+←` / `⌘[` 退回刚才读的地方，`Alt+→` / `⌘]` 再前进，鼠标侧键也可以。 |
| **脚注与元数据** | 真正的脚注：悬停预览，点按跳转，`↩` 返回；点按脚注定义就地编辑（其中的链接要按住 Ctrl/⌘ 才会打开，阅读模式里点按就打开）。YAML、TOML 元数据是一块安静的等宽文字，就地编辑。 |
| **行内语法展开** | 光标在标题、加粗、斜体、删除线、高亮、下划线、行内代码或链接里（或贴着它的边）时，这一段的 Markdown 标记（`# ` 至 `###### `、`**`、`` ` ``、`[文本](链接)` 等）就地以淡墨显出，显示期间是真实字符：增删 `#` 改标题级别或转为正文，改链接地址、删掉星号去掉样式。光标在一段样式的末尾、这个样式还开着时（刚按了 `Ctrl+B`，或把光标移到末尾）停在结束标记之前，接着打字仍是这个样式；手打完结尾的标记（比如第二个 `**`）之后光标留在标记后面，接着打的字是普通文字。行内成对的 HTML 标签（`<kbd>Ctrl</kbd>`、`<abbr title="…">文字</abbr>`、`<sub>`、`<sup>`、`<small>`、`<span>`）按标签之间文字的样式读，光标进入时同样在两侧显出标签；单个、不成对、空的和自闭合的标签仍是文字。显示和隐藏不算编辑，保存、复制和导出拿到的仍是文稿本身。 |
| **图片** | 粘贴截图不必先保存：零散的文稿把它放进 TypeDown 的临时目录，在所开文件夹里的文稿按你的选择放进 `assets/`、文稿旁的同名目录，或保持原路径。图片按原来的大小显示，最宽与正文相同。点按图片后，在图片正上方的文档流内展开单行等宽 Markdown 编辑条就地改写，不遮挡上文。 |
| **代码** | 本机着色，支持 24 种语言，悬停在代码块或聚焦时显现的一键仅图标复制按钮（复制后图标切换），光标在块内时右下角出现一枚小巧的语言标签。源码视图的字体、字号和行高与正文一致，Markdown 标记（`#`、围栏、列表符、`>`、`**`、反引号、链接的括号和地址）用次要墨色，标题用粗体。 |
| **主题与字体** | 暖纸浅色、炭墨深色、和纸・印刷，或跟随系统。正文和代码的字体均可按本机字体栈分别选择（不内置字体也不加载在线字体），导出跟着用同一套字体，任何时候都不用宋体点阵字。 |
| **导出** | 四套模板（纸墨长文、技术文档、分享长图、极简打印），支持异步不阻塞且可取消的 PDF 导出（默认 `216 DPI`，可选 `144 / 216 / 300 DPI`，支持 `A4 / Letter` 与页眉页码开关）、`2× / 3×` 长图 PNG（安全限高于 16,384 px 内）、可打印 HTML 和纯文本；正文、代码与高清图表字体均跟随「外观 → 字体」。PDF 里的文字可以选中、复制和查找，链接、目录和脚注可以点按。在「偏好设置 → 导出」里，内置导出参数位于并排的 `pandoc` 与 `weavon` 状态卡片上方（用于导出 DOCX、EPUB、矢量 PDF 等，Weavon 默认开启 `-f markdown+mark`），支持快捷预设与自定义参数模板，不经 shell 直接传入临时 Markdown 快照，添加后出现在 `≡` 文件菜单与命令面板中。 |
| **键盘优先** | `/` 斜杠命令、命令面板、一次找文稿名和正文内容的快速打开、在文件夹中查找、支持正则的查找替换、「偏好设置 → 快捷键」里带分组筛选与按键帽展示的全快捷键自定义，以及「偏好设置 → 通用」里的便携 JSON 配置备份与导入（自动排除本机日志与会话）。回车默认另起一段，也可以在「偏好设置 → 通用」里改成只换一行。 |
| **系统的对话框与托盘** | 文稿、文件夹和保存位置都在系统的文件对话框里选，书签、网络位置和最近的文件都在；它从当前文稿所在的文件夹开始。把文件夹拖到正文，或在启动时传入它的路径，就能在侧栏打开它。关闭窗口默认退出，也可以在「偏好设置 → 通用」里改成留在托盘（macOS 是菜单栏）。 |
| **复制为 AI 上下文** | 把选区、文稿或整个文件夹整理成一份干净的上下文，放进剪贴板。 |
| **稳妥保存** | 先写临时文件再改名，有恢复草稿和本地历史版本。重新启动后，每篇打开着的文稿都回到原来的光标和阅读位置。别的程序改了文件时，没有未保存编辑的文稿跟着更新，有编辑的先问你。 |
| **带签名的更新** | 「偏好设置 → 更新」在[官网](https://typedown.wz.io)镜像或 GitHub 上（由你选先问哪个，连不上时改问另一个）找到更新的版本后，展示格式化后的更新说明，可以安装并重启、退出时安装，或跳过这一版。只有发布清单带着应用内置公钥的有效 Ed25519 签名、归档的大小和 SHA-256 都对得上，才会接受。自动检查默认关闭，打开后可选每次启动、每天、每周或每月。未保存的文字会保留，重启后恢复。设置工具和「更新」标签上的一个小圆点标出有新版本。 |
| **诊断** | 「偏好设置 → 通用 → 诊断 → 记录运行日志」（默认关闭）在应用的数据目录里写 `typedown.log`：命令、只有名字没有路径的文件和文件夹、更新状态、警告和错误，从不含文稿内容。只保留最近的 256 KB，哪里也不发送。 |

<table>
<tr>
<td width="50%"><img src="docs/showcase-kami-zh.png" alt="和纸・印刷主题"><br><sub><b>和纸・印刷</b>，米白纸、墨蓝细线和暖色代码底</sub></td>
<td width="50%"><img src="docs/showcase-dark-zh.png" alt="炭墨深色主题"><br><sub><b>炭墨</b>，深色主题</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/showcase-rich-zh.png" alt="就地编辑 Mermaid 图表"><br><sub><b>就地编辑图表</b>，上方源码、下方实时预览，随写随存</sub></td>
<td width="50%"><img src="docs/themes.png" alt="偏好设置里的主题画廊"><br><sub><b>主题画廊</b>，在「偏好设置 → 外观」</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/export-sheet.png" alt="导出模板卡片"><br><sub><b>导出模板</b>，每次导出前选择</sub></td>
<td width="50%"><img src="docs/export-editorial.png" alt="纸墨长文 PDF 的一页"><br><sub><b>纸墨长文 PDF</b>，A4，带页眉和页码</sub></td>
</tr>
<tr>
<td colspan="2"><img src="docs/frameless-zh.png" alt="Windows 10 和 Linux 上使用的无边框窗口，窗口按钮在右上角"><br><sub><b>无边框窗口</b>，用于 Windows 10 和 Linux：圆角、细边框，最小化、最大化和关闭由 TypeDown 自己画</sub></td>
</tr>
</table>

截图由 `mise run shots` 在 Windows 原生离屏宿主渲染，内容全部来自隔离的示例文稿（[中文](docs/sample.md)、[English](docs/sample.en.md)）。

## 下载与安装

到 [typedown.wz.io](https://typedown.wz.io) 或 [GitHub Releases](https://github.com/DejavuMoe/TypeDown/releases/latest) 下载最新版本，两处是同一批文件。

| 平台 | 文件 |
| --- | --- |
| macOS（Apple Silicon） | `TypeDown-<版本>-macos-aarch64.tar.gz`，解压后打开 `TypeDown.app`（本机临时签名，未公证）。移到「应用程序」后，第一次打开前在终端运行 `xattr -dr com.apple.quarantine /Applications/TypeDown.app` |
| macOS（英特尔） | 从 v0.1.22 起有 `TypeDown-<版本>-macos-x86_64.tar.gz`，打开方法相同 |
| Windows（x64） | `TypeDown-<版本>-windows-x86_64-setup.exe` 安装程序，或 `TypeDown-<版本>-windows-x86_64.zip` 便携包（保留解压后的完整目录） |
| Linux（x64） | `TypeDown-<版本>-x86_64.AppImage`：单个文件，`chmod +x` 后直接打开。从 v0.1.26 起自带 GTK 4，系统里没有或版本较旧时也能用，比如 Ubuntu 22.04 和 Debian 12；更早的版本文件名是 `TypeDown-<版本>-linux-x86_64.AppImage`，用系统的 GTK。它不会自己更新，有新版本时带你去下载页，也可以用 AppImage 管理工具更新。系统的 GTK 是 4.14 或更新版本时（Ubuntu 24.04、Debian 13 或更新），还可以用 `TypeDown-<版本>-linux-x86_64.tar.gz`，解压后从目录里启动（保留完整目录），或者 `TypeDown-<版本>-linux-x86_64.deb`：`sudo apt install ./TypeDown-<版本>-linux-x86_64.deb`，更新时用同样的命令装新版本 |

每个版本都附 `SHA256SUMS.txt`。用 `sha256sum -c SHA256SUMS.txt --ignore-missing`（Linux）、`shasum -a 256 -c SHA256SUMS.txt --ignore-missing`（macOS）或 `Get-FileHash`（Windows）校验下载。从 v0.1.17 起，TypeDown 可以自己更新（「偏好设置 → 更新」，v0.2.2 以前位于「关于」），发布里的 `latest.json`、`latest.json.sig` 和 `notes.zh.md` 就是为此附上的。v0.1.16 及更早的版本没有更新功能，请回到同一页面手动更新一次。

macOS 和 Linux 的包由 CI 构建。每个版本都在真机上手工验证 Windows 包；macOS 与 Linux 还没验证的部分见 [#18](https://github.com/DejavuMoe/TypeDown/issues/18)。

## 架构与性能速览

数字为 `v0.2.2`，在一台 Windows 11 工作站上跑发布模式基准。每次运行都会起伏，请当作量级看待。方法和历史记录（含 `v0.2.0` 九次中位数）见[设计与性能](docs/design.md#性能与可复现基准)。

| 指标 | 结果 |
| --- | --- |
| `TypeDown.exe`（Windows） | 31,119,872 字节；`TypeDown.zip` 12.8 MB |
| 十万词文稿里打字 | P50 0.171 毫秒，P95 0.689 毫秒 |
| 解析这篇文稿 | 141 毫秒 |
| 重建索引、查找、跳转 | 22 毫秒、2.9 毫秒、2.0 毫秒 |
| 在 400 份文稿的文件夹里搜索 | 86 毫秒 |
| 在已着色的代码块里打字 | P50 0.274 毫秒，P95 0.716 毫秒 |
| 行内语法展开，3,000 段带样式的段落（291,778 个 UTF-16 单位） | 光标进出一段：P50 0.28 毫秒，P95 0.85 毫秒；在展开的段内打字：P50 0.12 毫秒，P95 0.14 毫秒 |
| 测试 | 36 组无界面套件、116 项原生界面、5 项基准 |

它为什么小而安静：

- 分层清楚：`App.tsx` 只装配原生窗口，`src/` 把编辑器会话、磁盘、Markdown 往返、索引、快捷键和表现层分开。
- 原生 RichEditor 保管光标、组合输入、撤销和表格。统计与大纲共用一份索引，停笔约 340 毫秒后重建。
- 不在眼前的文稿保留编辑会话，一共约 48 MB，大约是 22 篇 9 KB 的笔记；放不下的干净文稿休眠，只留文本、光标和滚动位置。有未保存编辑、冲突、正在保存或组字的文稿不休眠。在 Windows 11 上依次打开 30 篇 9 KB 的笔记后占 166 MB，30 篇 100 KB 的文稿占 365 MB。
- 图表和公式的缓存按条数和字节双重限额，pele 在第一次需要图表时才载入。
- 限制一篇文稿的主要是它由什么组成，而不是文件大小。文件最大 8 MiB；一张超过 6,000 格的表格、一个超过 15,000 项的列表，或约 40,000 个段落，会用源码视图打开，那里多大都能马上显示；按一下开关仍能切到正文，上限约为 20,000 格或 30,000 项。具体数字见[用户手册](docs/manual.md#大文稿)。

更多：[设计与性能](docs/design.md)讲清每个模块、Markdown 往返、保存与恢复、导出和基准，[用户手册](docs/manual.md)有完整的快捷键表。

## 本地开发与验证

TypeDown 用 NSH、TypeScript 和 TSX 写成。Node 只用来启动校验过的 [NSH](https://nsh.dev/) 工具，应用本身不需要 Node 或浏览器。

```sh
mise install        # Node 24.22.1
mise run setup      # 下载并校验固定版本的 NSH 工具
mise run dev        # 运行应用
mise run check      # 类型检查、无界面测试与文档一致性校验
mise run native     # 当前平台的原生界面测试
mise run bench      # 发布模式下的十万词编辑与写作基准
mise run shots      # 通过原生离屏宿主刷新文档截图
mise run build      # 打包当前平台并检查最终权限
```

请在目标系统上构建。CI 在 `macos-15`、`windows-2025` 和 `ubuntu-24.04` 上并行跑 `native`、`bench` 和 `package` 三条通道，`check` 只在 Linux 上跑一次，推送 `v*` 标签后发布归档、校验和与带签名的更新清单，并更新官网。项目约束见 [AGENTS.md](AGENTS.md)。

## 路线图与致谢

接下来要做的在[里程碑](https://github.com/DejavuMoe/TypeDown/milestones)里，一个版本一个。Rust 原生模块只在测量证明有瓶颈时才写。各版本完成的内容见[功能清单](docs/roadmap.md)。

基于 [NSH](https://nsh.dev/)（Apache-2.0）、绘制图表的 [pele](https://github.com/obsidianmd/pele)（MIT）和 [Lucide](https://lucide.dev/) 图标（ISC）。和纸・印刷主题与导出模板参考印刷出版物的编辑版面，不使用任何人的素材。快捷键沿用常见 Markdown 编辑器的习惯。完整声明见[第三方许可](THIRD_PARTY_NOTICES.md)。

TypeDown 以 [MIT 许可](LICENSE)发布。
