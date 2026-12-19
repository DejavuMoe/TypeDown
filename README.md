# TypeDown 0.1.1

TypeDown 0.1.1（build 2）是一款纯本地 Markdown 编辑器，面向 macOS、Windows 和 Linux。打开 `.md` 就能直接排版、勾选任务、编辑表格。按 `⌘/` 或 `Ctrl+/` 查看原文，再按一次回到正文。保存的仍是普通 UTF-8 文本，其他编辑器也能接着写。

![在 macOS 上编辑一篇带大纲、路线表格、引用和任务的旅行笔记](docs/typedown.png)

*macOS 15 原生宿主的离屏截图，内容来自隔离的示例文稿。*

## 0.1.1 界面与结构

Rich、Source 和 Read 三种视图共享 668pt 光学居中的正文画布。右下角浮动状态胶囊显示词数和预计阅读时间，点击后通过原生 `<Popover>` 查看统计。`<Command>` 命令面板集中搜索操作，`<DiffView>` 用于磁盘冲突和历史版本比较。`F8` 开启 Spotlight Focus Mode，Kubai Line 图标以本地 SVG 提供。

源码保持 11 个职责清晰的模块。

| 模块 | 作用 |
| --- | --- |
| `App.tsx` | 原生窗口与工作区装配 |
| `workspace.ts` | 标签、会话、恢复和冲突 |
| `markdown.ts` | Markdown 往返与 RichEditor |
| `analysis.ts` | 索引、大纲、统计、查找和替换 |
| `disk.ts` | 文件、附件、恢复和历史 |
| `export.ts` | A4 HTML5 打印和 Plain Text 离线导出 |
| `diagram.tsx` | Mermaid 子集和原生绘图 |
| `commands.ts` | 命令、菜单、快捷键和命令面板 |
| `shell.tsx` | 视图画布、窗口布局和状态胶囊 |
| `panels.tsx` | 查找、设置、统计和差异面板 |
| `icons.ts` | Kubai Line 本地图标映射 |

## 写作与整理

- **直接编辑**　输入 `#` 和空格创建标题，输入 `- [ ]` 或 `- [x]` 再按空格创建任务。选中文字显示格式工具。可以把选区复制为 Markdown，或把剪贴板内容按纯文本粘贴。使用「格式 → 添加中西文间距」整理选区或全文，改动可以一次撤销。
- **找回上下文**　左侧可切换大纲和多层文件树。没有打开文稿时默认从 `Documents` 开始，并隐藏 Windows 配置和开发目录。文件树标题旁的「打开文件夹…」进入 Quick Open，可输入绝对路径或 `~/` 路径切换目录。快速打开会搜索最近文稿和当前目录，也可拖入 Markdown 文件和目录。支持 `.md`、`.markdown`、`.mdown` 和 `.mkd`。要查子目录里的正文，在「编辑 → 在文件夹中查找」输入关键词后回车。搜索只读取磁盘上的文件，打开结果时会复核当前稿。
- **整理表格**　按 Tab 到下一个单元格。从表格菜单选择整列或整表，插入、复制、删除或移动行列，设置列对齐。首行按 Markdown 表头处理。
- **查找替换**　查找条提供区分大小写、全字匹配、正则表达式和选区内查找四个开关。先选中文字再打开查找，会显示「选区内查找」按钮，点亮后才限制范围。正文中查找可见文本，查标记请切到源码。替换内容按字面插入，全部替换可一次撤销。
- **图片随文稿走**　选择、拖入或粘贴本地图片时，先保存文稿。图片按内容去重，默认放在同级 `assets/` 子目录，写入相对链接。移动文稿时记得带上图片目录。远程图片保留地址并显示占位，不下载。
- **调整阅读体验**　设置中可切换中英文、明暗外观、字号和正文宽度，快捷键还可临时放大或缩小字号。专注模式收起侧栏和状态栏，打字机模式让正文光标尽量留在窗口中部。点击底栏字数可查看选区或全文统计和预计阅读时间。

## 公式、脚注与阅读预览

在正文里输入 `$A=\pi r^2$`，或用两行 `$$` 包住独立公式。光标移入表达式会显示等宽字体的公式源码，便于核对括号和下标。使用「格式 → 插入脚注」会自动编号并跳到文末的定义，点击回跳按钮返回引用处。在「段落」菜单里可以插入文稿元数据、独占一段的 `[TOC]` 和 Mermaid 图表。

用 TypeDown 打开示例文稿[《雨后的湖面》](docs/reading-sample.md)，按 `⇧⌘R` 或 `Ctrl+Shift+R` 查看整篇的原生阅读预览。点击目录跳到对应标题，按 Esc 继续编辑。图表支持流程图、状态图、时序图和饼图的常用语法。阅读视图使用独立的只读快照，可按目录和脚注跳转。公式保留原表达式，图表在本机绘制。

![早期 macOS 阅读视图示意，当前版本的公式以等宽源码显示](docs/reading.png)

## 导出与打印

从「文件 → 导出」保存自包含的 Print-Ready A4 HTML5 或 Plain Text 离线副本。HTML 使用 `@media print`、可点击的 `[TOC]`、脚注回跳、表格、任务和代码。公式保留原表达式，图表在本机转为两倍分辨率的 PNG，无法绘制时保留代码。纯文本会展开目录，保留图片说明和代码。

已保存的文稿可选择嵌入文稿目录下由相对路径引用的 PNG、JPEG，也可只导出替代文字。**嵌入原图可能保留照片中的定位等元数据**，分享前请检查。远程、越界和无法读取的图片会显示替代文字。

用「文件 → 导出并定位可打印 HTML」保存后，会在文件管理器中选中副本。手动用系统浏览器打开它，再选择打印。页面使用 A4 纸和 18 毫米页边距，实际分页由打印程序决定。

## 0.1.1 性能指标

- Windows 裁剪后的 `TypeDown.exe` 为 16.86 MB。
- Windows 编辑基准包含 100,000 个英文词、10,000 个段落、250 个标题、一个表格和一个代码块，并验证撤销、Markdown 往返和查找结果。
- Stage 3 的 GitHub Actions 在 `macos-15`、`windows-2025` 和 `ubuntu-24.04` 上执行检查、原生 UI、基准和打包。发布工作流为 `v*` 标签生成三平台归档、可选 Windows Setup 安装程序和 SHA-256 校验文件。

## 常用快捷键

常用组合参考 [Typora 公开快捷键](https://raw.githubusercontent.com/typora/support.typora.io/gh-pages/_posts/basic/2019-01-05-Shortcut%20Keys.md)。正文格式命令只在富文本编辑区生效。更多命令可从菜单或右上角 `…` 查看。

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 新建、打开、快速打开 | `⌘N`、`⌘O`、`⌘P` | `Ctrl+N`、`Ctrl+O`、`Ctrl+P` |
| 新建标签、重开关闭的文件 | `⌘T`、`⇧⌘T` | `Ctrl+N`、`Ctrl+Shift+T` |
| 保存、另存为、关闭标签 | `⌘S`、`⇧⌘S`、`⌘W` | `Ctrl+S`、`Ctrl+Shift+S`、`Ctrl+W` |
| 导出并定位可打印 HTML | `⌥⌘P` | `Ctrl+Alt+P` |
| 下一个、上一个标签 | `⌃Tab`、`⌃⇧Tab` | `Ctrl+Tab`、`Ctrl+Shift+Tab` |
| 命令面板、在文件夹中查找 | `⇧⌘P`、`⇧⌘F` | `Ctrl+Shift+P`、`Ctrl+Shift+F` |
| 设置、侧栏 | `⌘,`、`⇧⌘L` | `Ctrl+,`、`Ctrl+Shift+L` |
| 大纲、文件 | `⌃⌘1`、`⌃⌘2` | `Ctrl+Shift+1`、`Ctrl+Shift+2` |
| 放大、缩小、重置字号 | `⇧⌘=`、`⇧⌘-`、`⇧⌘0` | `Ctrl+Shift+=`、`Ctrl+Shift+-`、`Ctrl+Shift+0` |
| 源码、阅读预览 | `⌘/`、`⇧⌘R` | `Ctrl+/`、`Ctrl+Shift+R` |
| 专注、打字机 | `F8`、`F9` | `F8`、`F9` |
| 复制为 Markdown、粘贴为纯文本 | `⇧⌘C`、`⇧⌘V` | `Ctrl+Shift+C`、`Ctrl+Shift+V` |
| 查找、替换 | `⌘F`、`⌥⌘F` | `Ctrl+F`、`Ctrl+H` |
| 下一处、上一处 | `⌘G`、`⇧⌘G` | `F3`、`Shift+F3` |
| 选行、选格式范围、选词 | `⌘L`、`⌘E`、`⌘D` | `Ctrl+L`、`Ctrl+E`、`Ctrl+D` |
| 删除单词、清除格式 | `⇧⌘D`、`⌘\` | `Ctrl+Shift+D`、`Ctrl+\` |
| 上移、下移、复制段落 | `⌥⌘↑`、`⌥⌘↓`、`⇧⌥⌘↓` | `Alt+↑`、`Alt+↓`、`Alt+Shift+↓` |
| 文首、文末、回到选区 | `⌘↑`、`⌘↓`、`⌘J` | `Ctrl+Home`、`Ctrl+End`、`Ctrl+J` |
| 正文、标题一至六 | `⌘0`、`⌘1` 至 `⌘6` | `Ctrl+0`、`Ctrl+1` 至 `Ctrl+6` |
| 增加、减少标题级别 | `⌘=`、`⌘-` | `Ctrl+=`、`Ctrl+-` |
| 粗体、斜体、下划线、链接 | `⌘B`、`⌘I`、`⌘U`、`⌘K` | `Ctrl+B`、`Ctrl+I`、`Ctrl+U`、`Ctrl+K` |
| 有序、无序、任务列表 | `⌥⌘O`、`⌥⌘U`、`⇧⌘X` | `Ctrl+Shift+[`、`Ctrl+Shift+]`、`Ctrl+Shift+X` |
| 列表增加、减少缩进 | `⌘[`、`⌘]` | `Ctrl+[`、`Ctrl+]` |
| 引用、代码块、公式块 | `⌥⌘Q`、`⌥⌘C`、`⌥⌘B` | `Ctrl+Shift+Q`、`Ctrl+Shift+K`、`Ctrl+Shift+M` |
| 行内公式、脚注 | `⌥⌘M`、`⌥⌘N` | `Ctrl+Alt+M`、`Ctrl+Alt+N` |
| 插入图片、表格 | `⌃⌘I`、`⌥⌘T` | `Ctrl+Shift+I`、`Ctrl+T` |
| 表格内下方插行、删除行 | `⌘Enter`、`⇧⌘Backspace` | `Ctrl+Enter`、`Ctrl+Shift+Backspace` |

## 保存、恢复与隐私

文件名后的圆点表示尚未保存。默认手动保存，打开自动保存后，已命名且无冲突的文稿在停笔约 2.2 秒后写回。切换标签或返回应用时，未改动的文稿先比较文件大小和修改时间。写回前会再核对原文件内容，以识别大小和时间都相同的外部修改。出现冲突时，可以先比较磁盘文件与当前稿，或把原文作为副本打开。确认差异后再另存自己的修改，或重新载入磁盘版本。

停笔约 1.1 秒后会写本地草稿。正常退出时会等待保存并补写草稿，下次启动恢复未保存的编辑。关闭单个标签并选择「不保存」会删除该稿的恢复副本。关闭「恢复上次会话」只影响已保存标签的重开。通过「文件 → 查看本地版本」可把历史内容作为新文稿打开。

应用无账号、遥测、云同步、内置网页或网络授权。为直接编辑本地文件，NSH 清单允许读写系统权限范围内的本地磁盘，另授予主目录、剪贴板、文件选择器和桌面窗口等权限。最近路径、设置、草稿和版本保存在本机，**没有额外加密**。系统备份或同步工具仍可能复制这些文件。

| 平台 | 打包应用的数据目录 |
| --- | --- |
| macOS | `~/Library/Application Support/com.packr2.typedown/` |
| Windows | `%APPDATA%\com.packr2.typedown\` |
| Linux | `$XDG_DATA_HOME/com.packr2.typedown/`，默认 `~/.local/share/com.packr2.typedown/` |

当前版本按 UTF-8 读取，NSH 单次读取上限 64 MiB，写入上限 8 MiB，草稿还需预留元数据空间。建议在 8 MiB 以内编辑。复杂 Markdown、未支持语法和各平台的验证范围见[功能清单](docs/roadmap.md)。

## 从源码运行

UI 使用 [NSH](https://nsh.dev/) 0.10.1 的原生组件与 TypeScript，图标来自 [Kubai Line](https://icons.kubai.design/docs/static/)。应用运行时无需 Node、浏览器、WebView 或本地服务器。开发机通过 [mise](https://mise.jdx.dev/) 准备 Node 24.22.1，首次安装工具和类型检查需要联网。项目脚本对照固定的 SHA-256 校验 NSH 官方发行包。

```sh
mise install
mise run setup
mise run dev
```

| 命令 | 作用 |
| --- | --- |
| `mise run check` | TypeScript 检查及无界面回归测试 |
| `mise run native` | 当前平台原生宿主的离屏交互测试 |
| `mise run bench` | 发布模式下的十万词编辑基准 |
| `mise run build` | 打包当前桌面平台并检查最终权限 |

建议在目标系统上构建。macOS 需要命令行开发工具，默认生成本地临时签名的 `dist/macos/TypeDown.app`。在 Windows 上用本机 Rust、MSVC 及 Windows SDK 构建，脚本使用 NSH 生成的 Cargo 工程，关闭网络、语法着色与数学排版模块。Windows 的便携包在 `dist/windows/TypeDown.zip`，安装 Inno Setup 6 后可额外生成安装程序。Linux 使用 GTK 4，产物在 `dist/linux/TypeDown.tar.gz`。Windows 和 Linux 需保留解压后的完整目录。

也提供 `build-macos`、`build-windows` 和 `build-linux` 任务。macOS 包只能在 macOS 上构建。跨系统打包 Windows 或 Linux 时，脚本下载 x86-64 运行时，链接器可用环境变量 `NSH_LLD` 指定。Linux 还需要目标 GTK 及其依赖库。交叉打包无法验证原生窗口、输入法和文件关联。

[设计与性能](docs/design.md) · [功能与验证](docs/roadmap.md) · [开发约束](AGENTS.md) · [MIT 许可](LICENSE) · [第三方许可](THIRD_PARTY_NOTICES.md)
