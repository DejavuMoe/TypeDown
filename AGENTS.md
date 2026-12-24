# TypeDown 开发约束

## 产品边界

- 产品是 macOS、Windows、Linux 的本地 Markdown 编辑器。用 NSH、TypeScript、TSX 和系统原生控件实现。运行时不需要 Node、浏览器、账号、云同步服务或本地服务器。
- 禁止 WebView、DOM、远程页面、动态执行文档脚本、遥测与在线字体。新增能力先核对 `nsh.json` 与原生宿主的实际授权。外部 Markdown、HTML、链接和路径均视为用户数据。
- 网络只用于三件事，前两件可在「偏好设置 → 通用」关闭，第三件只在用户点「检查更新」或打开了默认关闭的「自动检查更新」之后发生：正文里 `http(s)` 图片用 `GET` 读取后交给原生 `<Image>` 解码（`network.http` 只放行 `GET` 与 `http`、`https`）；用户按 ⌘ 或 Ctrl 点按链接、或在链接卡片里选择打开时，把 `http`、`https`、`mailto` 地址交给系统浏览器（`openUrl` 只放行这三种）；检查更新时经 NSH 的 `nsh/updater` 读最新发布的 `latest.json`，来源只有 `nsh.json` 的 `updater` 声明的两个：GitHub 发布，和 `channels.mirror` 指的官网镜像 `https://typedown.wz.io/download/latest.json`（默认先问镜像，用户可改，先问的连不上才问另一个）；只在 `latest.json.sig` 是 `nsh.json` 里 `updater.publicKey` 的 Ed25519 签名、版本更新、归档的大小和 SHA-256 都对得上时才替换，请求不经 `capabilities.network`，代码里只能按名字选这两个来源，不得写别的地址，也不得发出任何关于用户的信息。导出、搜索和 AI 上下文不读取网络内容，`verifyPackage` 断言打包后的授权与此一致，并断言包里 `nsh/assets/nsh-updater.json` 的 id、版本、build、GitHub 仓库、镜像地址和公钥。
- Markdown 是文件格式。编辑器模型、目录、版本和恢复数据均可从文件或明确的用户编辑获得。禁止静默覆盖外部改动、用空内容兜底写回、因切换视图丢弃未提交输入。
- 快捷键、常见痛点和公开产品交互可作设计参考。不得复制其他产品的私有实现或资产。图标从 Lucide 选取，固定一个版本，线宽统一为 1.75，提交本地 SVG 和许可，清掉未引用资源。图标不做装饰性的动效，只在表达状态时变化（如箭头随展开转向）。

## 分层与性能

- `App.tsx` 只负责原生窗口与装配。`src/` 内将编辑器会话、磁盘操作、Markdown 往返、索引、快捷键和表现层分开。命令由菜单和键盘共用。能力依 NSH 固定版生成的类型核对，禁止手改 `.nsh`。
- 原生 RichEditor 保管光标、组合输入、撤销与表格。普通输入不重建会话，不往返全篇 Markdown，不写盘。只在正文改变时推进脏状态。统计与大纲复用同一索引，搜索复用已构建的索引。给昂贵路径补基准和上限。
- 异步文件操作捕获所属标签、文件版本与编辑序号。写入前验证目标，成功才清脏。对旧文档的晚到回调不可修改当前文档。恢复数据不得随保存失败或冲突消失。
- 除当前和上一份文稿外，不在眼前的干净文稿只保留文本、光标和滚动位置并释放编辑会话，撤销记录随之清空；有未保存编辑、冲突、正在保存或组字的文稿不休眠。图表与公式缓存按条数和字节双重限额，pele 在第一次需要图表时才载入。
- 未编辑块尽量逐字保留，测试 BOM、换行、尾部空白、代码围栏、列表、表格、引用和未支持的语法。不能无损解析的内容保留可编辑源码。块边缘的空格写成空格，不写成 `&#32;`，只有原样写出会改变含义时才用实体（`src/markdown.ts` 的 `spaces`）；升级 NSH 时对照它写出的 Markdown 有没有变化。
- 预览、版本比较与导出使用独立快照，不修改正文、选区或撤销栈。只在明确选择嵌入后为导出读取本地附件。给目录展开、图表绘制、图片解码和跨文件扫描设定资源上限，失败时保留原文或说明省略项。
- 查找、替换和排版应覆盖中文、反向选区、代理对和输入法组合输入。范围失效时取消受限操作。快捷键按平台验证，不能接管查找框等其他输入控件的编辑操作。
- 符合直觉的操作不加提示和引导文案，不符合直觉的先改到符合直觉。非必要不加开关。说明文字不套白底圆角框。弹窗、菜单和提示都用 TypeDown 自己的纸感界面，不用 `AlertDialog` 和 `Menu.popup`；只有选择文件、文件夹和保存位置用系统对话框（`FileDialog`），书签、网络位置和最近位置都在那里。托盘图标的菜单也是系统的，因为窗口收起后没有地方可画。
- 正文优先，顶部动作精简。控件可键盘操作，有语义、可读标签和可见焦点。亮暗主题、减少动态效果、中文输入、缩放和窄窗必须可用。动效和玻璃效果限于界面层，不影响正文对比度。

## 本地开发与验证

- `mise install`、`mise run setup` 准备 Node 和校验过的 NSH 工具。`mise run dev` 启动。`mise exec -- node scripts/nsh.mjs --help` 查看原生工具命令。升级 NSH 时同步六个平台架构的官方摘要与接口测试。
- `mise run check` 执行类型检查和无界面测试，各测试文件并行。界面测试按主题分在 `tests/ui-*.test.ts`，`native` 只跑这些；临时目录、打开应用和读源码等共用步骤在 `tests/kit.ts`，不在测试文件里另写。新增界面测试放进对应主题的文件，一个文件明显比其他的久时再拆。涉及 UI 跑 `mise run native`，涉及解析、索引、编辑性能跑 `mise run bench`。`mise run build` 生成本机包。各桌面原生行为以相应系统的验证为准。原生宿主不支持的测试步骤（如 `wheel`、`failImages`）返回 `ERR_NSH_TEST_UNSUPPORTED` 时，只把依赖它的断言留给无界面运行。
- Windows 打包时 `scripts/nsh.mjs` 让 NSH 经 `scripts/cargo.mjs` 调用 cargo，只为运行器去掉 `highlight` 与 `math`（代码着色和公式由 TypeScript 完成），`net`、`webp` 等 NSH 按应用需要保留的特性不动，并检查 `TypeDown.exe` 不含 syntect、能读网络图片和解码 WebP。运行器没有变化时 NSH 沿用上次编好的（`.nsh/rust/.built` 的记录按内容核对，旁边的 `lean.txt` 证明它出自当前的 `cargo.mjs`），CI 缓存它。CI 把每个系统拆成 `native`、`bench`（发布模式的全部测试加基准）、`package` 三条并行通道，类型、调试模式的测试和官网页面只在 Linux 上由 `check` 跑一次；只有 Windows 和 macOS 的 `package` 需要 Rust。macOS 的 `package` 在同一台 Apple 芯片的机器上再为英特尔 Mac 打一个包（`package macos --arch x86_64`，放在 `dist/macos-x86_64`），不占用更紧缺的英特尔机器；它要在真的英特尔机器上打开过才算验证。CI 上 Windows 的 `native` 分到两台机器，每台一次只开一个窗口：那里后开的窗口会抢走激活，让别的测试的菜单关掉；macOS 和 Linux 上几个文件并行，Linux 也分到两台。GitHub 的 macOS 机器少，排队超过 15 分钟的任务会被取消，所以那里的 `native` 和 `bench` 合在一台上。自己的 Mac 注册成标签为 `typedown-mac` 的 self-hosted runner 后，把仓库变量 `MACOS_RUNNER` 设成这个标签，测试就改到它上面跑，删掉变量就回到 GitHub 的机器；打包另由 `MACOS_PACKAGE_RUNNER` 决定，那里的归档会签名发给用户，只交给自己信得过的机器。仓库是公开的，注册期间外部贡献者的每个 PR 都要先批准才能运行，批准前看它有没有改 `.github/`、`scripts/` 和测试。和别的文件一起跑时失败的测试文件，最后单独再跑一次，以那次为准；单独也失败的才是真的失败，不要靠它放过写死时间的断言。
- Linux 打包时 `scripts/nsh.mjs` 编译 `scripts/linux-start.c`，链接进 NSH 的运行器，并检查成品带有它。它包住 GTK 的 `gtk_widget_add_controller`，让透明窗口的圆角外真正透明；对应的上游问题是 #7524，修复在 0.11.0 之后才合入，进稳定版后删掉这一段。它还包住 `gtk_style_context_add_provider`，让 NSH 给输入框的样式和上面那条规则排在用户自己的 `~/.config/gtk-4.0/gtk.css` 之前（上游 #7662），否则那里的主题会给输入框和光标铺上白底；改动后在装有主题的 Linux 上看光标、front matter 和窗口圆角。没有显卡时它让 GTK 用 cairo 绘制（在显示对象上写 `gsk-renderer`，并包住 NSH 预先打开显卡用的两个 `gsk_*_renderer_get_type`），不改环境变量；升级 NSH 或 GTK 后在没有显卡的容器里核对内存、磨砂胶囊和阴影。输入法先于快捷键收到按键、只带 Alt 的方向键每次有效，从 0.11.0 起由 NSH 自己做到，升级 NSH 时仍要用打包应用在 Fcitx 的候选窗模式下验证退格、回车和方向键，并连按几次 `Alt+↑`。在 x86-64 的 Linux 上打包还会生成 AppImage：appimagetool 和运行时的版本与 SHA-256 固定在 `scripts/nsh.mjs`，启动脚本是 `scripts/AppRun`，它不进 `latest.json`，应用内更新只用归档；随它发布的 `.zsync` 供 AppImage 管理工具更新，文件名改动时 `updateInfo` 的通配也要改，否则旧版本找不到更新。同一条通道还用 `dpkg-deb` 打 `.deb`，它也不进 `latest.json`。`linux-start.c` 启动时清掉用户目录里 `nsh run` 留下的开发用启动项和指向已删除 AppImage 的启动项，用户自己写的不动。
- 运行器必须用 `panic=unwind` 编译：NSH 靠展开栈让途中被收起的计算停下，`abort` 会在那里关掉应用（0.1.20 及以前的闪退），测试宿主看不到这个差别。改 `scripts/nsh.mjs` 的编译参数后要实际运行打包应用。
- 修改用户体验或存储策略时同步更新 `README.md`、`README_CN.md` 与 `docs/`。两份 README 讲同一件事，只写测得的数字和已发布的版本，改一份必须改另一份。`docs/` 里的每张图片都要被两份 README 或 `docs/*.md` 引用，截图只来自打包应用和隔离的示例文稿，没人引用的图片随改动删除。README 和文档里的相对链接与图片路径要能解析。
- 用打包应用截图或做界面验证时，设环境变量 `APPDATA` 指向临时目录，不碰真实的 `%APPDATA%\com.packr2.typedown`，结束后删掉临时目录。
- 开发和验证不得在系统里留下文件关联。打包应用在 Windows 上每次启动都把 `.md` 等扩展名和文件夹右键菜单写进 `HKCU\Software\Classes`，与 `APPDATA` 无关，结束进程或删掉目录都不会撤销。所以不直接运行 `dist` 里的 `TypeDown.exe`（它会把已安装版本的关联改指到 `dist`），只运行临时目录里的副本，启动前在副本的 `nsh/app.json` 里改掉 `id` 并删掉整个 `fileTypes`，命令行传入的文稿照样能打开。只有验证文件关联本身时才保留 `fileTypes`，结束后按测试 `id` 删掉 `Software\Classes` 下的 `<id>.<序号>`、各扩展名 `OpenWithProgids` 里的同名值和 `Directory\shell\<id>`，不动 `com.packr2.typedown` 自己的项。收尾时查一遍 `Software\Classes`，不应有测试 `id` 或指向临时目录、`dist` 的 TypeDown。
- 不要提交 `.tools`、`.nsh`、构建产物、真实用户文档和路径。测试数据只放在隔离目录。
- 待办写成 GitHub issue，用里程碑排期：一个版本一个里程碑，没定版本的放 `Backlog`，与产品边界冲突的不挂。里程碑和我们自己开的 issue 用英文写，回复反馈者用对方的语言。应用里绕开的每个 NSH 问题各有一条带 `upstream` 标签的 issue，写明上游的 issue 和 PR、绕开它的代码和修好后要删什么、验证什么；升级 NSH 前先逐条核对。`docs/roadmap.md` 只记方向和已完成的内容。版本发布后再关闭对应的 issue（提醒可以重新打开）和里程碑。
- 版本号只递增末位，`nsh.json` 的 `version` 与 `build` 一起改。发布分两步：先只推 `master`，等 `ci.yml` 在 macOS、Windows 和 Linux 上全部通过，再创建并推送带注释的标签触发 `release.yml`，不要把分支和标签一起推。`release.yml` 不构建也不测试：它找到同一提交在 `master` 上通过的 `ci.yml` 运行，取那次运行留下的归档和安装程序（保留 14 天），签名后发布；找不到就失败。打标签之前先写好 `release/<版本>.md`（英文）、`release/<版本>.zh.md`、`release/<版本>.zh-Hant.md` 和 `release/<版本>.ja.md`：前两份是应用里的更新说明和 GitHub 发布正文，四份都是官网的更新日志，缺一份 CI 就不通过。更新签名的私钥不进仓库，只放在 Actions 密钥 `NSH_UPDATER_KEY` 里，`release.yml` 用 `node scripts/nsh.mjs manifest` 为 GitHub 和镜像各签一份 `latest.json`，并从上一个 GitHub 发布的归档生成增量补丁（没有上一个发布就没有补丁，应用下载完整归档）；打包本身不需要私钥。派生仓库要同时改 `nsh.json` 的 `updater`、`verifyPackage` 里的常量和 `scripts/site.mjs` 里的地址，没有密钥时发布只含归档，其应用找不到更新，官网也不更新。
- 官网 `https://typedown.wz.io` 由 Cloudflare Pages 直接提供 `site` 分支的内容，不在那边构建。源码在 `master`：`site/<语言>.json` 是四种语言的文案（英文、简体、繁体、日文，讲同一件事，键必须一致，改一份必须改其余三份），页面结构在 `scripts/site.mjs`，它生成 `dist/site`，截图取自 `docs/`，更新日志取自 `release/`。网页沿用应用的样子：纸张配色由 `src/themes.ts` 生成，字体清单、字号和圆角与应用一致，图标取自 `resources/lucide`，不用大字标题、装饰图形和卡片。主角是一个用 HTML 重画、能真正打字的 TypeDown 窗口，应用的顶栏、侧栏、大纲或工具胶囊改动后要同步改它；`site/marks.js` 由生成器和浏览器共用。没有脚本或系统要求减少动态效果时页面仍须完整可读。下载按钮由 `site/system.js` 按浏览器识别系统，手机、平板和 Arm Linux 没有对应的安装包，只跳到下载列表；只有 Chromium 会说明处理器，Safari 和 Firefox 在英特尔 Mac 上也得到 Apple 芯片的包，所以列表里两种都写明；改识别规则先在 `site/system.test.mjs` 加用例，`node --test site/system.test.mjs` 运行。样式不用 `color-mix`、`:has` 一类旧浏览器没有的写法承担必需的效果。`site/cards/` 是分享链接时的预览图（1200 × 630，每种语言一张），首屏改动后重新截取。首页按浏览器语言跳转，其他语言用英文。`node scripts/site.mjs --preview` 在本地预览。
- `site` 分支只由 CI 写，不要手改、合并或从它开分支：`scripts/publish-site.sh` 每次用一个没有父提交的提交强制覆盖它，安装包因此不会在仓库里累积。它只放最新版本的安装包、增量补丁和镜像的清单，旧版本在 GitHub 发布页。GitHub 发布成功后 `release.yml` 更新它；只改网页文字时合入 `master` 后手动运行 `site.yml`，它沿用镜像上已有的文件。Cloudflare Pages 单个文件不能超过 25 MiB，超过时生成失败，要改放 R2。官网和应用一样不加统计、远程字体和第三方脚本。克隆仓库用 `git clone --single-branch` 可以不下载安装包。
- 跨平台的界面测试不写死单一系统的像素偏移（顶栏在 macOS 是 40 点、其他系统 36 点，Linux 默认是自绘外框），按相对几何断言，需要某种外框时用存储项 `frame` 强制。
- git 提交信息和标签说明保持干净，不加 `Co-Authored-By:` 之类的 AI 共同作者署名。
