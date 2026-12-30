# TypeDown 0.2.13 功能与验证清单

这是 `0.2.13`（build 42）的实际功能边界。日常操作见[用户手册](manual.md)和其中的[快捷键表](manual.md#常用快捷键)，实现与基准见[桌面设计](design.md)。以下按实际操作说明覆盖范围，参考 [Typora 公开快捷键](https://raw.githubusercontent.com/typora/support.typora.io/gh-pages/_posts/basic/2019-01-05-Shortcut%20Keys.md)。目前仍有部分语法、排版和系统交互差异。

## 0.2.13 新增

| 项目 | 说明 |
| --- | --- |
| 升级至 NSH 0.12.0 与 TypeScript 7.1.2（[#49](https://github.com/DejavuMoe/TypeDown/issues/49)、[#29](https://github.com/DejavuMoe/TypeDown/issues/29)、[#46](https://github.com/DejavuMoe/TypeDown/issues/46)、[#47](https://github.com/DejavuMoe/TypeDown/issues/47)、[#48](https://github.com/DejavuMoe/TypeDown/issues/48)、[#61](https://github.com/DejavuMoe/TypeDown/issues/61)、[#82](https://github.com/DejavuMoe/TypeDown/issues/82)） | 六大平台架构固定运行时升级至 NSH `0.12.0`（同步六平台官方 SHA-256 与 `THIRD_PARTY_NOTICES.md`）、TypeScript 升级至 `7.1.2`；获得原生 Markdown 中文强调（如 `**注意：**请看`）、中文标点前裸链接与段内空行往返（`markdown.ts` 保留边缘换行剥离与多段嵌套脚注展开 `noteParagraphs()`）、大量短段落/换行排版提速（`#61`）、更清晰的 Windows `.ico` 渲染、插件钩子安全修复（`#48`），并串行化 `persistPreferences()` 与加固 `Storage.setItem`/`removeItem` 异常处理；移除已由上游原生解决的四处绕行：Linux `absent` glibc 符号桩（改由 `verifyLinux` 解析 ELF64 `.gnu.version_r` 断言必需 glibc 2.35 并允许弱需求 2.39，`#47`）、`scripts/linux-start.c` 中的 `nsh run` 开发启动项清理（保留已删除 AppImage 清理、`cairo` 回退与 AppImage `readlink`/环境清理，`#46`）、macOS `onLayout` 焦点延迟（`#29`）与 Windows 开发宿主启动参数过滤（`#82`）；核对 Linux `.deb`（`#27`）：NSH 0.12.0 已去除 WebKitGTK 并补齐 GTK 4.14 与 glibc 2.35 依赖，但因 xz 压缩控在 Cloudflare Pages 25 MiB 限额、与 AppImage 单遍复用 AppDir、保留 `Section: editors`、`copyright` 与包名，继续沿用 `scripts/nsh.mjs` 的 `debian()` |
| 整窗平滑滚轮与分栏无障碍语义（[#188](https://github.com/DejavuMoe/TypeDown/issues/188)） | 在 `App.tsx` 主窗口启用 `<Window smoothWheel>` 接管全应用平滑滚轮滚动（移除 5 处零散单视图 `smoothWheel`），并为 `src/shell.tsx` 左右可调 `<Splitter>` 标注标准 `role="splitter"` |
| 导出（64 MiB）与图片（48 MiB）写入上限提升（[#169](https://github.com/DejavuMoe/TypeDown/issues/169)、[#180](https://github.com/DejavuMoe/TypeDown/issues/180)） | 将内置导出写入上限由 8 MiB 提升至 64 MiB（`EXPORT_LIMIT`）并更新五语超限指引与 `friendlyError` 匹配；将本地与剪贴板图片写入上限由 8 MiB 提升至 48 MiB（`PICTURE_BOUNDS.write === PICTURE_LIMIT`），移除 `copyOrLinkPicture` 的 `> 8 MiB` 仅链接回退与 8 MiB 剪贴板写入截断，文本文稿仍保持 8 MiB 上限 |
| Windows Inno Setup 增量更新修复与安全卸载清理（[#170](https://github.com/DejavuMoe/TypeDown/issues/170)） | 修复 Windows Inno Setup 增量补丁更新；重构 `scripts/nsh.mjs` 的 `patchWindowsIssContent()` 对齐 NSH 0.12.0 卸载模板，使 TypeDown 自定义清理严格在 `while not NshClose(Exe) ... Abort;` 之后与 `Run` 早退之前执行，并与 NSH 原生 `NshForget` 去重 |
| 代码语言选择器定位修复与「偏好设置 → 快捷键」筛选提速（[#185](https://github.com/DejavuMoe/TypeDown/issues/185)） | `src/shell.tsx` 的 `CodeLanguage` `<Overlay>` 改用 `placement="bottom"` 与 `computed` `lastList`，修复高分辨率 Windows 屏幕上列表顶出标题栏（`y = -4`）及首帧 `tall = 10` 闪烁（近底边自动向上翻转）；`src/preferences.tsx` 避免在「全部」与各分类下因录制/冲突/改键重复过滤数组，并将冲突确认 `<Collapsible>` 改为仅在当前激活行懒挂载 |
| 冗余旧代码与死导出清理（[#189](https://github.com/DejavuMoe/TypeDown/issues/189)） | 删除不再使用的 `src/tray.ts`（将 `Application.on('reopen', ...)` 内联至 `App.tsx`），移除未使用的 `isLocale`、`cjkFaces`、`TEMPLATE_MONO`、`lastTemplate`、`opens`/`closes` 与 `<Grow>` 无用属性 |
| 验证范围 | `mise run check`（`typedown-secrets` + TS `7.1.2` 0 类型错误、`tests/packaging.test.mjs` 8/8、无界面测试 39/39 文件 0 失败）、官网 `site/system.test.mjs`（21/21）与 `scripts/site.mjs`（5 语 `0.2.13`）、Windows 原生界面测试 `mise run native`（9/9 文件、166/166 项全部通过）、发布模式基准 `mise run bench`（5/5 通过：`editP50 0.171 ms` / `P95 0.329 ms`、`syntaxMoveP50 0.32 ms`、`syntaxTypeP50 0.13 ms`）、Windows 打包（`TypeDown.exe` 34,723,840 字节、`verifyPackage`/`verifyUnwinds`/`verifyRunner`、便携 ZIP 80 项 SHA-256 零 `fileTypes`、`.iss` 补丁核对）及隔离实机窗口冒烟测试（平滑滚轮、DPI 布局与零注册表残留）全部通过；macOS 与 Linux 由 CI 验证 |

## 0.2.12 新增

| 项目 | 说明 |
| --- | --- |
| 常见图片格式扩展、扩展名别名与缺失系统解码器回退（[#183](https://github.com/DejavuMoe/TypeDown/issues/183)） | 将 `pictureKinds`、`MIME_BY_EXT`、`safeSrc` 与 `localPictures` 扩展至 `.jfif`、`.jpe`、`.pjpeg`、`.pjp`、`.dib`、`.svgz`、`.apng`、`.ico`、`.avif`、`.heic` 与 `.heif`（上限 48 MiB，全链路原字节 1:1 保留，`.jxl` 因缺少系统默认解码器不列入 `pictureKinds` 但在既有文稿中仍识别缺失解码器提示）；新增 RFC 1952 `.svgz` 头校验与 16 MiB 有界 `gunzipSync` 解压（HTML 导出内嵌 `data:image/svg+xml;base64,...` 且不修改原文件）、`.ico`（PNG `IHDR` 与 40B DIB 最大帧）及 ISOBMFF `.avif`/`.heic`/`.heif`（`ftyp`/`meta`/`ispe`/`irot`，拦截 MP4/MOV 视频）严格魔数与仅读头尺寸解析；`PictureView` 与 `HtmlCard` 在 Windows NSH 0.11.1 `Image.getSize` 先行解析后 `<Image onError>` 触发时同步切换至五语缺失解码器／文件缺失标签（零重试循环，保留点击编辑）；保留 PDF `/DCTDecode` 与不透明 PNG/APNG `/FlateDecode` 快速直嵌通道，在 Canvas 导出遇到缺少系统解码器的图片时通过像素探针优雅降级并记入未嵌入提示，并在 `src/disk.ts` 中抽离 `copyOrLinkPicture` 准备后续 `copyFile` 切换（[#180](https://github.com/DejavuMoe/TypeDown/issues/180)） |
| 侧栏悬停与键盘聚焦操作渐变贴合行底色（[#181](https://github.com/DejavuMoe/TypeDown/issues/181)、PR [#186](https://github.com/DejavuMoe/TypeDown/pull/186)，由 `@catouse` 贡献） | 在 `src/panels.tsx` 新增响应式的 `tintedRow = computed(...)` 预合成非激活行 `0.45 × sidebar-accent + 0.55 × background`（暖纸 `#F1F0EA`、和纸 `#EDEBE1`、炭墨 `#1A1C21`，`ΔRGB = 0`），`rowActionsBg(live)` 为当前激活行保留 100% `sidebar-accent`、为文件夹与非当前文件行使用预合成色值，消除右缘操作浮层在空白处露出的深浅色带；同时为 `Documents` 与 `Files` 非激活行补齐 `focus-within:bg-sidebar-accent/45` / `group-focus-visible:bg-sidebar-accent/45`，使键盘 Tab 聚焦与鼠标悬停底色一致且不挪动中间省略长文件名 |
| 偏好设置遮挡下的 `#shell-stage` 生命周期优化（[#182](https://github.com/DejavuMoe/TypeDown/issues/182)） | 扩展 `src/motion.ts` 的 `sheetStepBack(open, active)` 增加 `occluded()` 与 `stageStyle()` 并以代际计数管理定时器与中断：偏好设置关闭的静止态 `stageStyle()` 返回 `undefined`（`#shell-stage` 零动画 `opacity`/`transform` 绑定）；偏好设置完成入场（`200 ms`，减少动态效果下 `0 ms`）并完全遮盖窗口后返回 `{ display: 'none' }` 挂起底层重绘、`0.72` 不透明度整窗离屏层与 `<Dock>` 模糊合成；关闭偏好设置的首帧同步恢复显示并保护正文 `pane` `onLayout` 不塌陷至 `0×0` |
| 「偏好设置 → 快捷键」直接列出未绑定命令（[#185](https://github.com/DejavuMoe/TypeDown/issues/185)，由 `@sekokin` 反馈） | 保持「添加中西文间距」等低频命令默认无快捷键（不破坏既有默认键位契约），且保持 7 枚 `shortcut-filters` 筛选标签以兼容 `680 pt` 窄窗；`src/preferences.tsx` 新增 `shortcutGroupOf`、`orderShortcuts` 与 `shortcutVisible`，在「全部」与各分类标签下无需搜索即可浏览并绑定全部命令（含「格式」下的「添加中西文间距」），按默认有键在前、默认无键在后稳定排序，录制或清除快捷键时行序不跳动，「已自定义」仍只列已修改项 |
| 中性灰 RGBA PDF/PNG 原地无损折叠为 `/DeviceGray`（PR [#178](https://github.com/DejavuMoe/TypeDown/pull/178)，由 `@volkan-creator` 共同贡献） | 在 `src/pdf.ts` 的 `opaque`、`opaqueAsync`、`preparePdfImage` 与 `preparePdfImageAsync`（`isAlphaAllOpaque` 之后）中，对全部五种 PNG 扫描行滤波（`0`–`4`）下 `R = G = B` 的纯中性灰 RGBA 行执行原地无损折叠（零额外像素缓冲分配，异步路径保留 `STRIP_ROWS` 分片让出与 `alive()` 取消检查），减小灰度 PDF 与紧凑 PNG 导出体积以缓解 NSH 8 MiB `fs.writeFile` 上限（[#169](https://github.com/DejavuMoe/TypeDown/issues/169)） |
| 构建与 CI Node.js 工具链升级至 `26.15.1` LTS（[#184](https://github.com/DejavuMoe/TypeDown/issues/184)） | 将 `mise.toml`、`.github/workflows/{ci,release,site}.yml`、`flake.nix`（`pkgs.nodejs-slim_26.out`）、`README.md`、`README_CN.md` 与 `docs/manual.md` 中的构建期 Node.js 版本升级至 `26.15.1` LTS；全套打包、官网与测试脚本在 Node 26 下零告警通过，桌面应用运行期仍无 Node 依赖 |
| 验证范围 | Node `v26.15.1` 下类型检查、`tests/packaging.test.mjs`、全量无界面测试（含五语 100% 覆盖、Lucide 69/69 图标与文档/链接/孤图/快捷键校验）、官网 `site/system.test.mjs`（21/21）与 `scripts/site.mjs --preview`（5 语 `0.2.12`），以及 Windows 原生界面测试（含 `#181`/`#186` 侧栏渐变、`#182` 舞台挂起、`#183` 图片格式与缺失解码器回退、`#185` 快捷键可见性）均已验证；三平台完整测试、基准与打包由 CI 验证 |

## 0.2.11 新增

| 项目 | 说明 |
| --- | --- |
| 五语本地化与分系统/语言原生字体预设（[#164](https://github.com/DejavuMoe/TypeDown/issues/164)、[#165](https://github.com/DejavuMoe/TypeDown/issues/165)） | 新增 `src/i18n.ts` 将界面本地化扩展至简体中文（`zh-Hans`）、繁体中文（`zh-Hant`）、英文（`en`）、日文（`ja`）与韩文（`ko`），兼容旧版 `language: 'zh'` 自动迁移、BCP 47 系统首选语言序列匹配、紧凑纸面 `<Select>` 语言选择器（`跟随系统` + 纯本族语自称）、更新检查 BCP 47 `locale` 透传、韩文官网 `site/ko.json` / `site/cards/ko.png` 及五语发布说明 `release/<ver>.ko.md`；`src/fonts.ts` 改为保存语义预设 ID（`''`、`serif`、`system`，兼容迁移旧版硬编码字体串），在 macOS、Windows 与 Linux 上按当前语言优先匹配各平台自带矢量字体栈并同步至 `canvasFontList` 与内置导出模板，严禁点阵宋/细明/Batang 与旧式下沉数字 Georgia；`tests/i18n.test.ts` 词法扫描全仓强制 100% 五语翻译覆盖与 5 语言 × 3 系统字体矩阵断言 |
| 原生 BMP、本地 SVG 与 TIFF 图片、48 MiB 粘贴上限与源码模式贴图（[#177](https://github.com/DejavuMoe/TypeDown/issues/177)，由 `@Palmyz` 反馈） | 实测核对 NSH 0.11.1 跨平台原生解码能力后，将 `pictureKinds` 与 `pictureKind` 扩展至 `.png`、`.jpg`/`.jpeg`、`.gif`、`.webp`、`.bmp`（严格 DIB 头校验）、本地 `.svg`（严格 UTF-8 XML `<svg>` 根节点校验，HTML 导出仅以 `<img src="data:image/svg+xml;base64,...">` 安全嵌入，严禁内联 `<svg>` DOM 注入）与 `.tif`/`.tiff`（LE/BE IFD0 校验），全链路**零格式转换**原字节保留；将图片读取与粘贴上限提升至 `48 MiB`（`PICTURE_LIMIT`），对 `8..48 MiB` 本地磁盘图片经 `FileDialog.openFiles` / 拖放直接原路径引用、对超 8 MiB 内存位图本地落盘前给出清晰本地化提示，并为源码模式（`<Editor testID="source">`）补齐剪贴板截图与图片文件直接粘贴及超 48 MiB 告警提示 |
| 自定义 API 凭据加密保险库、三段式上传菜单与精简偏好设置（[#161](https://github.com/DejavuMoe/TypeDown/issues/161)、[#162](https://github.com/DejavuMoe/TypeDown/issues/162)、[#163](https://github.com/DejavuMoe/TypeDown/issues/163)） | 新增原生模块 `ext/typedown-secrets`（`targets: ["windows", "macos"]`，Windows Win32 Credential Manager、macOS Security.framework Keychain 且无阻塞 ACL 弹窗，Linux 打包保持 `CARGO=false` 与 `glibc 2.35`）与 `src/secrets.ts`（自动回退 `${dataDir}/.vault/secrets.enc` `0700`/`0600` HKDF-SHA-256 + AES-256-GCM 独立加密库），采用只写覆盖「替换 / 删除」交互（移除明文显隐开关，启动自动迁移 `0.2.10` 明文密钥为不透明 `urn:typedown:slot:*` 引用，`storage.json`、日志与备份零明文密钥）；「偏好设置 → 图片 → 上传方式」精简为 `关闭 / Pail / 自定义 API` 三项，移除 `picgo`/`piclist` `process.execute` 白名单并将旧配置无缝迁移至 `PicGo / PicList Server` 预设；清理偏好设置冗余说明文字与官网折叠教程，在「图片」页右上角新增 `配置指南 ↗` 链接 |
| 侧栏大目录性能、同名路径消歧与收起侧栏顶栏圆点（[#171](https://github.com/DejavuMoe/TypeDown/issues/171)、[#172](https://github.com/DejavuMoe/TypeDown/issues/172)） | 文件树与「已打开文稿」静止态回收 56 pt / 28 pt 悬停按钮宽度并改用右缘渐变动作浮层，移除底部挡板改为内层 `pb-14` 连续滚过磨砂 `<Dock />`，补充截断时才显示的右侧全名 `<Tooltip>`、`#splitter` 双击自适应 `fitSide` 与按窗口比例放宽的侧栏上限、6 层以上缩进微压缩、「全部折叠」（新增 `chevrons-down-up.svg`，共 69 枚 Lucide 图标）、`O(1)` `entryOf` / `hasInTree`、6 并发有界 `ahead()` 预读，以及异步子目录展开（`<= 120 ms`）与行内 `NameRow` 的连续 `createSlides` 动效；对 `index.md`、`_index.md`、`README.md` 与同名打开标签在顶栏、窗口标题、「已打开文稿」与「快速打开」中以淡墨显示 `<父目录> / <文件名>`，仅在侧栏收起时于顶栏恢复未保存/冲突圆点，平滑测量标题改名宽度并以弹簧 `<Collapsible>` + `place.hold(true)` 展开磁盘冲突横幅 |
| 连续形变浮动工具条与 `HtmlCard` 单实例弹簧源码抽屉（[#173](https://github.com/DejavuMoe/TypeDown/issues/173)、[#174](https://github.com/DejavuMoe/TypeDown/issues/174)） | `SelectionBar`（`224×36`）与 `LinkCard`（`440×40`）原位连续形变（仍有选区时按 `Escape` 平滑退回选区栏），将所见即所得模式 `Ctrl/⌘+K` 统一到 `LinkCard` 并预填现有链接或剪贴板 URL（源码模式保持行内 `[文本](链接)`），为 `TableBar` 两步删除及 `LinkCard`、`LinkPeek`、`InlinePreview`、`InlineEditor` 补齐平滑布局与 `lingers` 退场；`HtmlCard` 保持底部单一 `<HtmlView>` 实例常驻挂载并在上方以弹簧 `<Collapsible>` 展开等宽源码抽屉，超宽多列 HTML `<table>` 置于横向 `<Scroll>` 容器内保持可读列宽 |
| 本地版本↔比较连续形变、文件夹查找保持与响应式打磨（[#175](https://github.com/DejavuMoe/TypeDown/issues/175)、[#176](https://github.com/DejavuMoe/TypeDown/issues/176)） | 「本地版本」（新增相对时间标签）与「比较」面板连续尺寸形变并支持 `← 版本列表` 返回恢复选中项，纸面弹窗统一接入缩放微抬升进退场，「在文件夹中查找」会话期内保留查询词与结果并将 200 条/512 文件上限提示固定在滚区顶部，「移动到…」由 `<Growing>` 动态伸缩高度；打开偏好设置时底层 `#shell-stage` 轻微退后（`0.985` 缩放 / `0.72` 不透明度）并支持导出设置与本地版本的深层返回栈，条件子项接入弹簧 `<Collapsible>`，「快捷键」分组筛选升级为原生 `<Tabs>` 滑动胶囊指示条，`≡` 纸面菜单同帧同步高度并带方向微落定，适配 `680 pt` 窄窗折行，为超长代码块提供视口吸顶纯图标复制按钮，并为大纲补齐完整键盘方向键导航与单节弹簧折叠 |
| 紧凑 PDF/PNG 导出、按日轮转运行日志与移除系统托盘（[#166](https://github.com/DejavuMoe/TypeDown/issues/166)、[#167](https://github.com/DejavuMoe/TypeDown/issues/167)、[#168](https://github.com/DejavuMoe/TypeDown/issues/168)） | PDF 导出直接以 `/Filter /DCTDecode` 嵌入符合条件的 8 位 RGB/灰度 JPEG 与原生像素不透明 PNG（跨页去重、升级异步级别 6 Flate 压缩），长图与社媒卡片导出以 `compactPngAsync` 剥离冗余透明通道，并在 `friendlyError` 中翻译 NSH 8 MiB `fs.writeFile` 写入超限错误；运行日志迁至 `${dataDir}/logs/typedown-YYYY-MM-DD.log`（跨午夜轮转、单日 2 MiB 上限、启动清理 14 天前旧日志、结构化会话头、含空格未加引号路径与凭据脱敏、精简「打开日志文件夹」按钮）；移除「关闭窗口时留在托盘」设置、系统托盘逻辑与 `resources/tray.svg`，关闭主窗口直接退出并兼容旧配置 |
| 验证范围 | 无界面全量测试 39/39 文件（661 项 NSH 测试 + 5 项打包测试）通过（0 类型错误，含 100% 五语翻译覆盖与 5 语言 × 3 系统字体矩阵、Lucide 69/69 图标与声明核对、文档/链接/孤图/快捷键校验），Windows 原生界面测试 9/9 文件（162/162 项）全部通过，发布模式全量测试 39/39 与基准 5/5 通过（`editP50` `0.181 ms` / `P95` `0.201 ms`、`syntaxMoveP50` `0.268 ms`、`syntaxTypeP50` `0.109 ms`），官网 21/21 与 `--preview`（5 语 `0.2.11`）构建通过，Windows 打包（`TypeDown.exe` 33,235,968 字节、便携 ZIP 14,144,747 字节 / 80 项 SHA-256 零 `fileTypes`、`.iss` 补丁与 `verifyPackage` 权限、更新器与白名单核对）及零注册表测试残留校验全部通过；macOS 与 Linux 由 CI 验证 |

## 0.2.10 新增

| 项目 | 说明 |
| --- | --- |
| 独立「偏好设置 → 图片」分页与移除 `openLinks` 开关（[#158](https://github.com/DejavuMoe/TypeDown/issues/158)） | 新增 Lucide `image.svg`（共 68 枚 1.75px 图标，同步 `THIRD_PARTY_NOTICES.md`），在偏好设置「外观」与「导出」之间新增独立「图片」分页，将本地图片存储、远程图片加载与图片上传集中管理；移除多余的「在浏览器中打开链接」开关与空「网络与隐私」分组，外部 `http`/`https`/`mailto` 链接默认直接打开（其余协议继续拦截），并保留旧版 JSON 配置备份导入兼容 |
| 多图床独立配置、自定义 HTTP API 图床上传与四语指南（[#159](https://github.com/DejavuMoe/TypeDown/issues/159)、[#160](https://github.com/DejavuMoe/TypeDown/issues/160)） | Pail、PicGo、PicList 与自定义 HTTP API 各自独立持久化配置（切换/卸载自动提交草稿，兼容 `0.2.9` 扁平 `pail*` 字段）；新增自定义 HTTP API 上传器，支持 `POST`/`PUT`、`multipart`/`binary`/`json` 请求体（安全 JSON 转义与 `{path}` 临时路径）、敏感请求头/字段掩码与显隐开关、配置备份自动脱敏（请求头/表单字段/查询参数/URL 用户凭据）、带原型链防护的 JSON 路径 `||` 回退链、纯文本与 URL 模板解析、URL 前缀、6 套内置主流图床预设、严格 `http(s)://` 校验、30 秒超时与取消、1×1 PNG 探针测试上传以及失败/取消自动回退本地保存；更新 `nsh.json` `network.http` 白名单至 `GET`/`POST`/`PUT`（同步 `verifyPackage`、`tests/packaging.test.mjs` 与 `AGENTS.md`）；新增 `docs/image-upload.md` 并同步 README、用户手册与官网四语图床示例 |
| 单行独立块级公式（`$$...$$`）（[#154](https://github.com/DejavuMoe/TypeDown/issues/154)、PR [#156](https://github.com/DejavuMoe/TypeDown/pull/156)，由 `xingcanlee` 贡献核心解析） | 识别独占一行的单行 `$$...$$` 段落为块级数学公式；源码模式新增 `COMPACT_MATH` 为定界符淡色与等宽公式体着色并避免 `*` 斜体误判和表格模式误切；所见即所得模式 `formulaBlockAt` 支持在单行 `$$...$$` 末尾按回车直接转为公式块（光标落于下方、一步可撤销），编辑后按多行写回、未编辑块逐字保留单行原文 |
| 有界缓存 `<Canvas>` 公式绘制与 HiDPI Mermaid 预览（[#155](https://github.com/DejavuMoe/TypeDown/issues/155)、PR [#157](https://github.com/DejavuMoe/TypeDown/pull/157)，由 `xingcanlee` 贡献 Canvas 渲染基础） | `src/diagram.tsx` 新增主题无关的有界 LRU `formulaFrames` 缓存（192 条 / 2 MiB），移除跨平台 256 字符渲染断层并保持导出 SVG 缓存剥离 AST，切换明暗/和纸主题触发零次 TeX 重排（直接用 `ink(look())` 重绘 `<Canvas>`）；`src/math.ts` `extent()` 与 `py = 0.16 * size` 修复 125%+ 缩放下上标顶部裁切；`diagramCard.draw` 接入响应式 `displayScale()`（`pixelScale` 纳入 `renderMermaidSvg` 缓存键）实现 HiDPI 清晰 Mermaid 预览 |
| macOS 清空或改绑查找快捷键后保持点击可用（[#80](https://github.com/DejavuMoe/TypeDown/issues/80)、PR [#152](https://github.com/DejavuMoe/TypeDown/pull/152)，由 `catouse` 协助提交） | `src/commands.ts` `installCommands` 在 macOS 清空或改绑查找快捷键后，在空白窗口与源码模式接住未分配的 `mod+f` 防止后续点击失效（不影响自定义绑定与已聚焦控件），补齐 `docs/design.md` 说明与 `tests/ui-find.test.ts` 4 项原生界面回归测试 |
| 验证范围 | 无界面全量测试 38/38 文件（630 项 NSH 测试 + 5 项打包测试）通过（0 类型错误，含 Lucide 68/68 图标与声明核对、文档/链接/孤图/快捷键校验），Windows 原生界面测试 9/9 文件（150/150 项）全部通过，发布模式基准 5/5 通过（`editP50` `0.176 ms` / `P95` `0.247 ms`、`syntaxMoveP50` `0.272 ms`、`syntaxTypeP50` `0.112 ms`），官网 21/21 与 `--preview`（4 语 `0.2.10`）构建通过，Windows 打包（`TypeDown.exe` 32,914,432 字节、便携 ZIP 13,929,377 字节 / 80 项 SHA-256 零 `fileTypes`、`.iss` 补丁与 `verifyPackage` 权限 `GET`/`POST`/`PUT`、更新器与白名单核对）全部通过；macOS 与 Linux 由 CI 验证 |

## 0.2.9 新增

| 项目 | 说明 |
| --- | --- |
| 可选本机命令行图床上传（[#139](https://github.com/DejavuMoe/TypeDown/issues/139)） | 新增 `src/upload.ts` 并在「偏好设置 → 通用」增加默认关闭的「图片上传」配置组，仅经 `capabilities.process.execute` 白名单直接调用本机已安装的 `pail`、`picgo` 或 `piclist`（含 macOS Homebrew/usr-local 绝对路径，不经 shell，不向 `capabilities.network.http` 放行 `POST`，凭据由工具自行保管）；支持 Pail 存储桶、路径前缀、URL 类型、冲突策略与账号配置、本机 CLI 状态检测与测试、上传进度与取消、阅读模式异步竞态防护，以及失败或取消时自动回退本地保存不丢图；同步 `scripts/nsh.mjs` `verifyPackage`（`PROCESS_EXECUTE`）与 `AGENTS.md` 边界声明 |
| 打字时大纲当前章节高亮零闪烁（[#145](https://github.com/DejavuMoe/TypeDown/issues/145)） | `src/analysis.ts` 新增 `activeRichHeading`、`activeSourceHeading`、`richHeadings` 与 `sourceOffset`，在防抖索引尚未刷新期间以 O(log H) 实时解析标题位置（带唯一键映射回退）；`src/workspace.ts` 跟踪 `indexedRev` / `indexedSize` / `indexedText` 并在 `refresh()` 中批量同步 `index` 与 `outlineRow`；`src/panels.tsx` 固定 `Outline` `<List>` 的 `keyExtractor` 为 `r.key`；`src/shell.tsx` 将富文本与源码滚动采样收紧至真实滚动位移触发并避开打字机居中动画与输入窗口 |
| `Ctrl/⌘+K` 行内直接插链与选区卡片分离（[#146](https://github.com/DejavuMoe/TypeDown/issues/146)） | 将 `mod+k`（`w.insertLink()`）与 `SelectionBar` 的 `do-link`（`LinkCard`）解耦：在富文本与源码视图按下 `Ctrl/⌘+K` 按 Typora 习惯就地插入或展开 `[文本](链接)` / `[]()`（剪贴板含有效网址时自动预填，一步可撤销，代码块与阅读模式保护，且在已展开行内/标题标记收起后精确重映射偏移），选区浮动条链接按钮继续打开浮动 `LinkCard` |
| 上下文感知纯文本粘贴与短代码 URL 保护（[#147](https://github.com/DejavuMoe/TypeDown/issues/147)） | 解析与往返时屏蔽 Hugo/模板短代码（`{{< ... >}}` / `{{% ... %}}`）内的网址避免被 GFM 自动转链破坏；在短代码、引号属性、行内代码、原生 HTML 标签与已展开 Markdown 链接目标内粘贴网址或文字时保持纯文本，不误转为 Markdown 链接 |
| 源码模式粗体标题光标对齐修复（[#148](https://github.com/DejavuMoe/TypeDown/issues/148)） | 将 `src/source.ts` 源码视图标题装饰由不参与文本度量的 `class: 'font-bold'` 改为参与原生文本度量的 `EditorDecoration.fontWeight: 'bold'`，修复中英文粗体标题光标定位与选区边界偏移 |
| 应用内更新重启确认、偏好设置过渡与连续进度条（[#149](https://github.com/DejavuMoe/TypeDown/issues/149)、[#150](https://github.com/DejavuMoe/TypeDown/issues/150)、[#151](https://github.com/DejavuMoe/TypeDown/issues/151)） | 点击「安装并重启」前前置未保存文稿纸面确认（`confirmUpdateRestart`，支持保存／保存全部／不保存／取消，按 `(id, serial)` 追踪已确认放弃的草稿保护下载期间的新编辑），并新增独立 `'restarting'` 状态避免 `'waiting'` 闪烁；为偏好设置开合与分页切换加入合成层 `sheetMotion` + `lingers` + `pageTurn` 过渡（离场禁用命中与无障碍隐藏，遵循减少动态效果并还原编辑器焦点），将「关于」页署名统一为 `Made with ❤️ by Dejavu Moe · Under MIT License`；引入 `progressMotion` + `<ProgressBar>` 以临界阻尼弹簧与上限 `0.95` 的渐近爬升驱动更新下载与右下角忙碌进度条 |
| 侧栏大目录折叠动效修复与超长文件名中间省略（[#153](https://github.com/DejavuMoe/TypeDown/issues/153)） | 修复 `src/slide.ts` 与 `src/panels.tsx` 大目录折叠/展开残影重叠与视口外过度拉伸问题：改用固定宽度 `overflow-hidden` 裁切盒与 GPU 合成层 `slides.inner(one)` 抽屉保持与下方兄弟行在 `v ∈ [0, 1]` 全程齐平、将 `room` 限制在文件夹下方的可见行数内、以 `knownRows` 差异阻止后台 `ahead()` 预读中断折叠动画并加 `foldSeq` 防过时回调与越界回退；全面审计 `Fill`、`Documents`、`FindBar`、`Growing` 的 `reduceMotion()` 守卫并将 `Documents` 布局动画收敛至单行关闭；为侧栏文件树、`Leaving`、根文件夹名、拖拽预览、已打开文稿、快速打开、「移动到…」与顶栏 `doc-title-text` 启用原生 `textOverflow: 'ellipsis-middle'` 中间省略 |
| 验证范围 | 无界面全量测试 38/38 文件（613 项 NSH 测试 + 5 项打包测试）通过（0 类型错误，含 Lucide 67/67 图标与声明核对、文档/链接/孤图/快捷键校验），Windows 原生界面测试 9/9 文件（144/144 项）全部通过，发布模式基准 5/5 通过（`editP50` `0.175 ms` / `P95` `0.196 ms`、`syntaxMoveP50` `0.288 ms`、`syntaxTypeP50` `0.14 ms`），官网 21/21 与 `--preview` 构建通过，Windows 打包（`TypeDown.exe` 31,638,016 字节、便携 ZIP 13,386,992 字节 / 79 项 SHA-256 零 `fileTypes`、`.iss` 补丁与 `verifyPackage` 权限/更新器/白名单核对）全部通过；macOS 与 Linux 由 CI 验证 |

## 0.2.8 新增

| 项目 | 说明 |
| --- | --- |
| 纯粹 4 模式底栏胶囊与右上角设置按钮（[#130](https://github.com/DejavuMoe/TypeDown/issues/130)） | 左下角磨砂胶囊收拢为纯粹的 4 枚视图模式（阅读、源码、专注、打字机）；将设置按钮（保留更新红点）迁至右上角紧邻大纲开关（大纲展开与收起态均位于同一位置，平衡两侧留白保持文稿名居中），专注模式下同步隐藏 |
| 精简 5 组菜单、macOS 应用菜单与快捷键分组对齐（[#131](https://github.com/DejavuMoe/TypeDown/issues/131)、[#132](https://github.com/DejavuMoe/TypeDown/issues/132)） | macOS 原生 `TypeDown` 应用菜单收纳「关于 TypeDown」「检查更新…」与「偏好设置…」；「文件」菜单移除重复的偏好设置并按文档、文件夹、版本与磁盘、导出重排为 4 组语义分区；Windows / Linux `≡` 菜单与「偏好设置 → 快捷键」筛选标签收敛为 5 组（文件、编辑、段落、格式、视图），表格命令按上下文在段落内呈现（macOS 段落末尾另设表格子菜单） |
| 空白页无占位提示与紧凑自适应链接卡片（[#133](https://github.com/DejavuMoe/TypeDown/issues/133)、[#144](https://github.com/DejavuMoe/TypeDown/issues/144)） | 移除空白文稿的占位提示文字，仅留安静闪烁的光标；`LinkPeek` 改用 `min-w-[180px] max-w-[440px]` 单行自适应卡片（两行截断加完整地址悬停提示、行内复制与按需打开图标），去掉禁用外链时的常驻提示语 |
| 平滑打字机居中、严格内部行内语法展开与行内嵌字图片（[#134](https://github.com/DejavuMoe/TypeDown/issues/134)、[#140](https://github.com/DejavuMoe/TypeDown/issues/140)、[#141](https://github.com/DejavuMoe/TypeDown/issues/141)） | 打字机模式改用可随时打断的 rAF 三次缓出居中（忽略 `<4pt` 抖动并遵循减少动态效果）；行内 Markdown 标记（含 8 类行内样式与成对 HTML 标签）改为仅在光标严格位于样式内部时展开，点按起止边界不跳行，已展开态在边界保持开启、单字符样式在末尾可展开、标题仍保持从行首展开 `# `；与正文文字混排的行内图片（`isInlineWithText`）按行高基线对齐显示，悬停浮出放大预览卡，点击弹出浮动单行编辑浮层（阅读模式不弹出），独立图片与纯徽章行保持不变，导出端同步行内排版 |
| Icy 风格 GFM 告警块、自然荧光高亮与块级对齐属性（[#136](https://github.com/DejavuMoe/TypeDown/issues/136)、[#142](https://github.com/DejavuMoe/TypeDown/issues/142)、[#143](https://github.com/DejavuMoe/TypeDown/issues/143)） | 解析并无损往返五类 GitHub Markdown 告警块（`NOTE`、`TIP`、`IMPORTANT`、`WARNING`、`CAUTION`）、可选自定义标题与空 `>` 分隔行，新增 4 枚 1.75px Lucide 告警图标（共计 67 枚）、斜杠命令与编辑器内彩色图标+标题栏叠加渲染，完整支持 HTML / PDF / 长图 / 3:4 社媒卡片 / 纯文本 / 极简打印导出；`==高亮==` / `<mark>` 升级为自然双层水彩荧光笔质感并提升深色对比度；支持段落末尾 `{.align-left|center|right|justify}` 块级对齐无损往返及导出端中英文两端对齐；补齐 3:4 社媒卡片 `drawCards()` 与 `report` 模板回归测试 |
| 按需懒加载、有界缓存与内存泄漏治理（[#137](https://github.com/DejavuMoe/TypeDown/issues/137)、[#134](https://github.com/DejavuMoe/TypeDown/issues/134)） | 新增轻量化共享有界文本测量模块 `src/measure.ts` 取代多处重复 `OffscreenCanvas` 实例；`pages.ts`、`math.ts` 与外部导出重路径改为按需懒加载；将 `Source.previous` 纳入 48 MiB 休眠池；清除导航历史对已关闭标签的强引用、清理目录树缓存、为代码着色缓存增加字节上限，并在外部文件同步时压缩已替换的 `blocks[]` 条目 |
| Windows 零注册表便携包、安装程序可选项、Linux AppImage 清理与 macOS CI 稳定性（[#135](https://github.com/DejavuMoe/TypeDown/issues/135)、[#138](https://github.com/DejavuMoe/TypeDown/issues/138)） | Windows 打包剥离 `app.json` 中的 `fileTypes` 使便携 ZIP 零注册表写入；Inno Setup 安装程序直接以可选任务（默认勾选）管理 Markdown 文件关联与文件夹右键「Open with TypeDown」并在卸载时完整清理（同步清理 `0.2.7` 及以前遗留键）；移除 Linux `AppRun` 中的 `inode/directory`；稳定 macOS CI 小屏窗口下的重启滚动恢复测试 |
| 验证范围 | 无界面全量测试 37/37 文件（584 项 NSH 测试 + 4 项打包测试）通过（0 类型错误，含 Lucide 67/67 图标与声明核对、文档/链接/孤图/快捷键校验），Windows 原生界面测试 9/9 文件（137/137 项）全部通过，发布模式基准 5/5 通过（`editP50` `0.166 ms` / `P95` `0.516 ms`、`syntaxMoveP50` `0.296 ms`），官网 21/21 与 `--preview` 构建通过，`mise run shots` 刷新全部文档截图，Windows 打包（`TypeDown.exe` 31,638,016 字节、便携 ZIP 13,355,819 字节 / 79 项 SHA-256 零 `fileTypes`、`.iss` 补丁核对）与隔离实机视觉及零注册表残留验证（`#130`–`#138`、`#140`–`#144`）全部通过；macOS 与 Linux 由 CI 验证 |

## 0.2.7 新增

| 项目 | 说明 |
| --- | --- |
| 引用块石灰色细竖线与方向感知合成动效（[#120](https://github.com/DejavuMoe/TypeDown/issues/120)、[#121](https://github.com/DejavuMoe/TypeDown/issues/121)） | 将「和纸・印刷」引用块左侧竖线调整为 `2.5pt` 暖石灰（`#BDB8AA`）配 `#E8E5DA78` 轻底色与均衡上下留白，浅色与深色模式亦改为克制的次墨细线，消除段首光标紧贴高亮竖线产生的双竖线冲突；移除硬编码 `fadeInUp`，为选区气泡栏、`LinkCard`、`LinkPeek`、`Rise` 与右下角通知卡片引入方向感知的合成层 `popoverMotion`（`±5pt` 位移、`0.96→1` 缩放、`180ms` 缓出进场与 `lingers(110)` 退场，退场时禁用点击命中并遵循减少动态效果） |
| 代码块复制显隐与底部语言标签打磨（[#122](https://github.com/DejavuMoe/TypeDown/issues/122)） | 代码块右上角采用磨砂玻璃悬停/聚焦复制按钮；冷启动即在静止态显示右下角克制语言标识，单行代码块中复制按钮与语言标签并排对齐互不遮挡，多行代码块保持右上复制、右下语言标签；聚焦时平滑展开为带 `Grow` 下拉的交互式语言选择器，专注与阅读模式下自动隐去语言选择器 |
| Lucide 图标更新与统一偏好设置卡片排版（[#123](https://github.com/DejavuMoe/TypeDown/issues/123)、[#124](https://github.com/DejavuMoe/TypeDown/issues/124)） | 新增 `copy.svg`、`file-output.svg` 与 `circle-arrow-up.svg`（删除 `clipboard-copy.svg`，保留 `external-link.svg` 与 `arrow-up.svg`，同步 `scripts/site.mjs` 与 `THIRD_PARTY_NOTICES.md`，共计 63 枚线宽 `1.75` 的本地 Lucide 图标）；统一六大偏好设置分页的字号与字重阶梯，以细腻的 `bg-card` 纸面卡片归纳交互选项、保持独立说明文字严格无框，并移除「外观 → 字体」的三组 `font-*-sample` 预览框 |
| 视觉化导出设置重构、「关于」与「更新」页体验升级（[#125](https://github.com/DejavuMoe/TypeDown/issues/125)、[#126](https://github.com/DejavuMoe/TypeDown/issues/126)） | 「偏好设置 → 导出」以五张响应式视觉版式缩略图卡片（`TemplatePicker`）取代纯文本按钮，根据所选版式动态呈现纸墨长文底色或社媒卡片版式与 8 色纸面色块并实时刷新缩略图，将页面与画质收进统一卡片，外部工具卡精简为干净的 `v3.15` / `v0.3.2` 版本号并在双工具就绪时自动隐去 PATH 提示，「自定义导出」增加 `Pandoc` / `Weavon` 引擎徽标；「关于」页版本号可直达发布页标签，署名改为 MIT 许可声明配「官方网站 · 开放源码 · 第三方开源许可」三联底栏（无外链箭头与运行时版本行）；「更新」页去掉嵌套 `max-h-[264px]` 滚动框使更新日志随主页自然展开，并可在已是最新时直达当前版本更新说明 |
| 独立模板短代码保留与 Mermaid 图表/卡片对比度提升（[#127](https://github.com/DejavuMoe/TypeDown/issues/127)、[#128](https://github.com/DejavuMoe/TypeDown/issues/128)） | 列表项后紧跟的独立 Hugo/模板短代码（`{{< ... >}}` / `{{% ... %}}`）保持位于列表外并与前项逐字节保留单 `\n` 往返，同时收紧正则确保行内多短代码及不配对分隔符在列表与段落中不被误拆；提升 `diagramPalettes`（`kami`/`light`/`dark`）节点描边、连线与底面对比度，并强化 `SourceCard`/`Field` 编辑边框（阅读模式保持无边框） |
| 滚动条 `slideAndFade` 动效与原生平滑滚轮（[#129](https://github.com/DejavuMoe/TypeDown/issues/129)） | `Scrollbar.setTheme` 改用 `slideAndFade`（`idle: 950`、`enter: 160`、`exit: 260`）与悬停平滑加宽滑块，并在全部五处支持 `smoothWheel` 的 `<Scroll>`/`<List>` 视图（大纲、应用菜单、导出其他格式面板、偏好设置与斜杠菜单）开启原生平滑滚轮 |
| 验证范围 | 无界面全量测试 36/36 通过（0 类型错误，含 Lucide 63/63 图标与声明核对、文档/链接/孤图/快捷键校验），Windows 原生界面测试 9/9 文件（129/129 项）全部通过，发布模式基准 5/5 通过，官网 21/21 与 `--preview` 构建通过，`mise run shots` 刷新全部文档截图，Windows 打包与隔离实机视觉验证（`#120`–`#129`）全部通过；macOS 与 Linux 由 CI 验证 |

## 0.2.6 新增

| 项目 | 说明 |
| --- | --- |
| 升级至 NSH 0.11.1 与上游绕行清理（[#119](https://github.com/DejavuMoe/TypeDown/issues/119)、[#26](https://github.com/DejavuMoe/TypeDown/issues/26)、[#40](https://github.com/DejavuMoe/TypeDown/issues/40)、[#45](https://github.com/DejavuMoe/TypeDown/issues/45)、[#67](https://github.com/DejavuMoe/TypeDown/issues/67)、[#68](https://github.com/DejavuMoe/TypeDown/issues/68)） | 六大平台架构固定运行时升级至稳定版 NSH `0.11.1`（同步校验官方 SHA-256）；移除 Linux `scripts/linux-start.c` 中已原生修复的透明圆角外底色（`#26` / 上游 `#7534`）与用户 `gtk.css` 覆盖输入框/光标（`#45` / 上游 `#7718`）绕行；移除 `src/analysis.ts` / `src/shell.tsx` 中 `Ctrl+End` 的 `followCaret` 绕行（`#40` / 上游 `#7631`，打包应用 60 段与 400 段实测直达文末且空闲 CPU 归零）；移除 `src/markdown.ts` 分隔线后空标题双重 `setContent` 重试（`#68` / 上游 `#7822`）；验证列表内未闭合 HTML 注释不再崩溃并保留其他异常语法兜底（`#67` / 上游 `#7821`）；修复 `src/diagram.tsx` 图表/公式卡片挂载 100 毫秒内首击竞态；合入社区 PR [#113](https://github.com/DejavuMoe/TypeDown/pull/113)（由 `catouse` 提交的链接地址持久化回归测试）。另实测 [#32](https://github.com/DejavuMoe/TypeDown/issues/32)（macOS 测试宿主双击仍选词）与 [#61](https://github.com/DejavuMoe/TypeDown/issues/61)（空闲 CPU 归零但大量短段落首次排版仍 O(n²)）尚未完全关闭，退回 `Backlog` 留存实测数据 |
| 右下角双槽通知卡片与精细导出进度条（[#116](https://github.com/DejavuMoe/TypeDown/issues/116)） | 全局通知与后台任务锚定窗口右下角（`bottom-3 right-3`，与左下角工具胶囊水平齐平），不受侧栏、大纲或偏好设置开关影响，出现时平滑淡出右下角字数并在结束后恢复；微抬升纸面卡片（`bg-card`）将瞬态通知（`w.toast`）与后台任务（`w.busyTask`）拆为双槽堆叠互不覆盖；PDF 与分页社媒卡片导出在底缘呈现 `2.5px` 主色进度条并保留内联取消按钮 |
| 衬线导出数字基线对齐与本机中文衬线自动回退（[#117](https://github.com/DejavuMoe/TypeDown/issues/117)） | 移除导出 `TEMPLATE_SERIF` 与编辑器 `SERIF` 预设首位的 `Georgia`（彻底消除旧式下沉数字导致 `1. 浏览网页` 等编号标题错位），改以齐线数字的本机中日韩与西文衬线栈优先（`Source Han Serif SC`、`Noto Serif CJK SC`、`Source Serif 4`、`Cambria`，零内置字体、严禁点阵宋体）；新增零权限 `hasLocalCjkSerif()` 检测，未安装高质量中文衬线时自动将整套衬线模板回退至统一无衬线本机栈，并放宽五套模板标题行高（`1.28`）与段下呼吸留白 |
| 「和纸・印刷」主题与导出和纸色系统一（[#118](https://github.com/DejavuMoe/TypeDown/issues/118)） | 将 `palettes.kami`（以及 `diagramPalettes.kami`、`inks.kami` 与 `kamiColors.function`）统一至内置导出的温润和纸与墨蓝色系（`#F5F4ED` / `#FAF9F5` / `#141413` / `#1B365D` / `#E8E6DC`），保持写作主题与导出模板解耦并尊重「外观 → 字体」，在外观主题下增加一行无框边界说明 |
| 精简更新下载进度条与「关于」页（[#114](https://github.com/DejavuMoe/TypeDown/issues/114)、[#115](https://github.com/DejavuMoe/TypeDown/issues/115)） | 移除「偏好设置 → 更新」下载进度条右侧的「取消」按钮，使进度条全宽与百分比右缘对齐；「关于」页去掉行内第三方项目罗列，在信息行加入标准干净的「第三方开源许可」链接（指向 `THIRD_PARTY_NOTICES.md`，无外链箭头），底部隐私说明独立成行 |
| 验证范围 | 无界面全量测试 36/36 通过（0 类型错误，含本机 Pandoc / Weavon 实测与文档/链接/孤图/快捷键校验），Windows 原生界面测试 9/9 文件（127/127 项）全部通过，发布模式基准 5/5 通过，官网 21/21 与 `--preview` 构建通过，`mise run shots` 刷新全部文档截图，Windows 打包与隔离实机视觉验证（`#116`、`#114`、`#115`、`#117`、`#118`、`#40`）全部通过；macOS 与 Linux 由 CI 验证 |

## 0.2.5 新增

| 项目 | 说明 |
| --- | --- |
| 源自 Kami 排版的内置导出升级（[#105](https://github.com/DejavuMoe/TypeDown/issues/105)） | 参考 [Kami](https://github.com/tw93/Kami)（MIT）重构内置打印与卡片排版引擎，扩充为五套模板（纸墨长文、技术文档、社媒卡片、极简打印、专刊报告）：温润和纸 `#F5F4ED` / 象牙 `#FAF9F5` / 墨蓝 `#1B365D`、500 字重标题、细腻中文微字距、无竖线三线表、双遍分页真实页码的杂志风编号 `[TOC]`、YAML/TOML 元数据刊头与专刊独立封面/目录/章节分页；社媒卡片提供八色高对比纸面（均 ≥ 8.8:1）与长图 / `1242×1660` 3:4 分页卡片 PNG；支持「模板推荐 / 跟随编辑器字体」（零内置字体），重绘五模板缩略图，并在「关于」页与 `THIRD_PARTY_NOTICES.md` 按 `Kami` 项目名致谢 |
| 偏好设置「更新」页顺序优化（[#106](https://github.com/DejavuMoe/TypeDown/issues/106)） | `UpdatesPage()` 将「自动更新」配置组置于更新检查与更新说明卡片上方，展开更新说明时不挤压静态选项；同步更新提示文案与 `update-notes` 滚区留白 |
| 表格工具条留白与安全两步删除（[#107](https://github.com/DejavuMoe/TypeDown/issues/107)） | `useTableBar` 将工具条垂直间距提高至 `b.y - 36`（与表头上边框留出 ≥ 6 pt 间隙）并在超长表格吸顶时加阴影层次；非空表格点击删除先就地转为 3 秒「确认删除」警示药丸（Esc、移开光标、焦点/指针离开或超时自动解除），二次确认后一步可撤销删除并显示带「撤销」动作的提示；空表格一键直删 |
| 统一「导出其他格式…」面板（[#109](https://github.com/DejavuMoe/TypeDown/issues/109)） | `≡ → 文件` 与 macOS 文件菜单收敛为单一「导出其他格式…」入口，打开原生纸面 `ExportOtherSheet`（实时探测 Pandoc / Weavon 版本、列出已配置项或未配置时的快捷预设、记住上次选择、直达导出设置）；命令面板保留所有已配置外部导出的直接检索；默认预设聚焦 DOCX / EPUB（自定义 Weavon PDF 仍可通过 `+ 自定义…` 添加），并在设置页说明系统 PATH / Scoop / winget / Homebrew（回应 [#108](https://github.com/DejavuMoe/TypeDown/issues/108) 第 1 项约束） |
| 外部导出图像保真、资源路径与容器校验（[#110](https://github.com/DejavuMoe/TypeDown/issues/110)） | `src/external.ts` 新增纯本机 `.webp → .png` 临时转码（基于 `OffscreenCanvas`，严禁联网，退出时清理临时文件），修复 `weavon 0.3.2` 导出 PDF 时有损 WebP 图像色块错乱与 DOCX 嵌入 `.webp` 兼容问题；默认预设含 `--resource-path {dir}` 并为旧配置自动补齐；原子落盘前校验非空与 PDF / DOCX / EPUB 容器完整性并提取 `stderr` 警告；`tests/external.test.ts` 新增对本机 `pandoc 3.15` 与 `weavon 0.3.2` 的实机二进制与 PDF XObject RGB 像素验证 |
| 界面字体与正文字体分离（[#111](https://github.com/DejavuMoe/TypeDown/issues/111)、[#108](https://github.com/DejavuMoe/TypeDown/issues/108)） | `FontKind` 扩展为 `'ui' | 'body' | 'mono'`，「偏好设置 → 外观 → 字体」在正文与代码上方新增独立的「界面」字体（无衬线、衬线、系统、自定义四档与预览）；`dress()` 由 `uiFont` 驱动界面 `font-sans`，正文、源码、脚注、目录、安全 HTML 块与导出独立跟随 `bodyFont`；配置备份 JSON 完整支持 `uiFont`/`ownUi` 并兼容 `0.2.4` 备份 |
| Windows 10 原生 DWM 窗口外阴影（[#112](https://github.com/DejavuMoe/TypeDown/issues/112)、[#108](https://github.com/DejavuMoe/TypeDown/issues/108)） | 新增 `usesTransparentFrame(os, custom)`（仅 Linux 自绘外框透明）；Windows 10 自绘无边框窗口改用 `transparent={false}` 搭配 `shadow` 与直角 1px 边框，启用原生 Windows DWM 外阴影与齐平贴边分屏；Linux 透明圆角自绘窗口与 Windows 11 / macOS 原生标题栏保持不变 |
| 验证范围 | 无界面全量测试 36/36 通过（0 类型错误，含本机 `pandoc 3.15` / `weavon 0.3.2` 实测），Windows 原生界面测试 9/9 文件全部通过，发布模式基准 5/5 通过，官网 21/21 与 `--preview` 构建通过，`mise run shots` 刷新全部文档截图，Windows 打包与隔离实机视觉验证通过；macOS 与 Linux 由 CI 验证 |

## 0.2.4 新增

| 项目 | 说明 |
| --- | --- |
| 偏好设置导出与导入（[#64](https://github.com/DejavuMoe/TypeDown/issues/64)） | 「偏好设置 → 通用 → 配置备份」支持导出与导入带版本号（`schema: 1`）的便携 JSON 配置文件，自动剥离 `updateChecked`、`skippedUpdate`、`log` 等本机状态与当前会话，先读取校验再纸面确认；自定义字体自动追加本机回退字体栈 |
| 显示非 Markdown 文件与防卡顿重扫（[#98](https://github.com/DejavuMoe/TypeDown/issues/98)） | `entryShown()` 在开启「显示非 Markdown 文件」后显示图片、PDF 等所有非隐藏文件及目录，点击非文本资产在系统文件管理器中定位；`rescan()` 改为按展开目录限并发分批扫描、代次取消并清理陈旧预取缓存，切换时取消在途滑动动画避免 `tree-fill` 错位 |
| 异步不阻塞与可取消 PDF 导出（[#99](https://github.com/DejavuMoe/TypeDown/issues/99)） | `src/pdf.ts` 新增异步分片 `buildPdfAsync()`（异步 `zlib.inflate`/`deflate` + 256 行分块去透明通道），`drawPages()` 与 `prepareAssets()` 逐页/逐图让出主线程并响应 `alive()` 取消；导出期间使用独立忙碌提示（无完成勾选图标）展示实时页码进度与「取消」按钮 |
| 高清晰度导出、字体跟随与内置导出参数（[#100](https://github.com/DejavuMoe/TypeDown/issues/100)） | 默认 PDF 清晰度提升至 `216 DPI`（支持 `144 / 216 / 300 DPI`）并按倍率高清栅格化 Mermaid SVG；「偏好设置 → 导出」新增「内置导出」分组（默认版式、PDF 清晰度、`A4 / Letter`、`2× / 3×` 长图安全限高、页眉页码开关），导出卡片展示当前参数摘要与直达入口；`canvasFontList()` 统一同步编辑器正文/代码字体到 PDF 与图表 |
| 链接编辑卡片就近锚定与状态修复（[#102](https://github.com/DejavuMoe/TypeDown/issues/102)） | `LinkCard` 改用 `<Overlay>` 锚定到当前选区/光标（自动上下翻转、点击外部关闭、延迟武装避免点击选区链接图标当帧误关），修复纯文本空 URL 时按钮误显「移除链接」及行内展开语法编辑链接被静默还原的问题 |
| 上下文浮动条边界与交互加固（[#103](https://github.com/DejavuMoe/TypeDown/issues/103)） | 代码块内禁用 `SelectionBar`，首行与边缘选区通过 `bubbleMenuPlacement` 自动翻转与布局内边距偏移严格留在正文列内；`TableBar` 在超长表格滚动时随视口吸顶；`LanguagePill` 候选列表迁入 `<Overlay>` 不被顶栏裁切并支持 `↑/↓/Esc` 与自适应宽度 |
| 格式与瞬态界面互斥状态机（[#104](https://github.com/DejavuMoe/TypeDown/issues/104)） | 下划线（`U`）与删除线（`S`）互相清除且一步可撤销；代码块内禁用行内格式命令与菜单项；`LinkCard`、行内标题重命名（`TitleInput`）与菜单等瞬态弹层互斥，退出重命名后自动归还编辑器焦点 |
| 三级 QA 保障与按需自动截图（[#101](https://github.com/DejavuMoe/TypeDown/issues/101)） | 新增配置导入导出、异步 PDF 事件循环响应度与取消、高 DPI 导出、非 Markdown 重扫、浮动条与互斥状态机的单元与原生端到端用例；`mise run check` 内置文档相对链接、零孤图与快捷键表一致性检查；新增 `mise run shots` 刷新全部 23 张文档截图 |
| 验证范围 | 无界面全量测试 36/36 通过（0 类型错误），Windows 原生界面测试全部通过，发布模式基准 5/5 通过，官网 21/21 与 `--preview` 构建通过，`mise run shots` 刷新全部 23 张文档图；macOS 与 Linux 由 CI 验证 |

## 0.2.3 新增

| 项目 | 说明 |
| --- | --- |
| Nix flake 构建修复（[#91](https://github.com/DejavuMoe/TypeDown/issues/91)） | `scripts/nsh.mjs` 的 `verifyLinux()` 保留 `scripts/linux-start.c` 校验，仅在非 Nix 且具备 `dpkg-query` 的 Debian/Ubuntu 便携打包环境断言 `glibc 2.35`，修复 Nix（glibc 2.44）及非 Debian 环境下的构建失败 |
| 视图模式交互与互斥规则（[#93](https://github.com/DejavuMoe/TypeDown/issues/93)） | 进入源码模式时与阅读模式一致自动暂停并禁用打字机模式，返回所见即所得后自动恢复；专注模式保持可与源码模式组合；纯文本文件锁定源码切换按钮；菜单/命令面板勾选状态与底栏一致；官网交互窗口同步 |
| 跨版本更新日志渲染（[#94](https://github.com/DejavuMoe/TypeDown/issues/94)） | `scripts/nsh.mjs manifest` 写入 `latest.json` 与 `notes.zh.md` 前清理行内 Markdown 标记，兼顾 `0.2.1` 及更早客户端阅读；`src/updates.ts` 与 `src/preferences.tsx` 补全斜体/删除线解析、清理行内 `<Text>` 样式并将更新说明滚区放宽至 260 点 |
| 滚动与图片/卡片编辑的大纲跟踪（[#95](https://github.com/DejavuMoe/TypeDown/issues/95)、[#96](https://github.com/DejavuMoe/TypeDown/issues/96)） | 移除 `onScroll` 过宽的全局 `!typedIn()` 拦截，滚轮即刻清除 `moved` 死区并改用正文列多点回退采样；`tab.shifted()` 刷新保留滚动/锁定章节不回跳旧光标；为 `PictureView` 与所有非 Front Matter 的 `useLiveSource` 卡片统一接入 `pageHooks.holdOutline` |
| 外观字体预设说明与预览（[#97](https://github.com/DejavuMoe/TypeDown/issues/97)） | 代码字体预设更名为「默认 / 系统 / 自定义」，在正文与代码设置行下标明本机回退字体栈（明确不内置字体），并将预览改用纸面微底衬与高可读中英数、`1lI`/`0O` 样句 |
| 验证范围 | 无界面测试 36/36 通过（0 类型错误），Windows 原生界面测试 9/9 文件全部通过，官网 21/21 与 `--preview` 构建通过；macOS 与 Linux 由 CI 验证 |

## 0.2.2 新增

| 项目 | 说明 |
| --- | --- |
| 克制的状态圆点与自动清理（[#79](https://github.com/DejavuMoe/TypeDown/issues/79)） | 移除顶部标题栏的未保存圆点与侧栏已打开干净文稿的蓝色圆点，仅在侧栏保留琥珀色（未保存）与红色（冲突）提示；在已打开的文件夹内切换离开干净文稿时自动关闭并释放其会话，草稿、文件夹外文稿与前进/后退历史均照常保留 |
| 所见即所得行内编辑（[#84](https://github.com/DejavuMoe/TypeDown/issues/84)） | 光标进入各级标题时在行首就地显出 `# ` 至 `###### ` 标记（移除页边 `H1`–`H6` 指示）并与行内样式标记共存，编辑 `#` 数可一步撤销地升降级别或转为正文；点按图片改为在图片正上方文档流内展开单行等宽 Markdown 编辑条；移除链接悬停气泡；有元数据或任意内容块时不再显示空文档占位提示 |
| 脚注稳定与点击体验（[#85](https://github.com/DejavuMoe/TypeDown/issues/85)） | 编辑脚注定义时通过 `pageHooks.holdOutline` 锁定大纲高亮并暂停滚动采样，防止大纲跳回上方章节；上标脚注引用改用布局 `marginBottom` 与更宽的胶囊命中区，悬停可靠显示手形指针 |
| 代码块留白与悬停复制（[#86](https://github.com/DejavuMoe/TypeDown/issues/86)） | 代码块上下内边距收紧为 12 点（左右 16 点）；右上角仅图标的复制按钮默认隐藏，悬停在代码块任意区域、聚焦或复制后才平滑显现 |
| 菜单动效与模式胶囊（[#87](https://github.com/DejavuMoe/TypeDown/issues/87)） | 菜单与斜杠列表改用统一的合成层缩放、位移与透明度动画（220 毫秒打开 / 150 毫秒收起，遵循减少动态效果）；阅读模式与源码模式互斥切换（专注与打字机仍可自由组合）；底部胶囊增加分组细竖线与柔和的圆角主色激活底 |
| 偏好设置「快捷键」与「导出」焕新（[#88](https://github.com/DejavuMoe/TypeDown/issues/88)） | 「快捷键」增加横向分组筛选标签（全部、各菜单分组、已自定义）、拆分按键帽徽标与按需显示的逐行恢复按钮；「导出」改为并排的 Pandoc / Weavon 状态卡片、等宽格式徽标与带 `✓` 标记的快捷预设，Weavon 默认开启 `-f markdown+mark` 以正确转换 `==高亮==` |
| 独立「更新」标签与精简「关于」页（[#89](https://github.com/DejavuMoe/TypeDown/issues/89)） | 偏好设置左侧扩为六个分类，将检查更新、格式化更新说明（圆点、加粗引导词、等宽行内代码药丸，无原始反引号）、进度条与自动更新开关迁入「更新」页；「关于」页精简为纯信息展示（`v0.2.2 (31)`、`Made with ❤️ by Dejavu Moe`、独立信息行与致谢行，不带外链箭头） |
| 性能、内存与运行器瘦身（[#90](https://github.com/DejavuMoe/TypeDown/issues/90)） | 优化文稿内查找（`33.55 → 2.92 ms`）、400 篇并发文件夹搜索（`312.41 → 85.8 ms`）与 AI 上下文收集（`78.86 → 12.56 ms`）、中西文间距（`327.11 → 102.43 ms`）与保存快照（`299.03 → 28.84 ms`）、带样式 Markdown 解析（`319.86 → 199.94 ms`）与成批写出（`332.32 → 163.01 ms`）、代码着色（`173.77 → 115.36 ms`）和大文稿预检；按需导入 `export.ts`、收紧空闲会话与缓存上限；Windows 与 macOS 运行器同时裁去未使用的 `media`、`highlight`、`math` 并为 Windows 启用 `/OPT:REF`、`/OPT:ICF`（保留 `panic=unwind`），Windows `TypeDown.exe` 降至 31,119,872 字节（`-230.5 KiB`），便携 ZIP 降至 12,821,849 字节（`-58.4 KiB`） |
| macOS 菜单快捷键拦截（[#81](https://github.com/DejavuMoe/TypeDown/issues/81) / [#83](https://github.com/DejavuMoe/TypeDown/pull/83)，由 volkan-creator 提交） | 打开模态面板、菜单、确认卡片、快捷键录制或偏好设置时，暂停应用菜单栏快捷键与动作 |
| 验证范围 | 无界面测试 36 组全部通过（0 类型错误、61/61 Lucide 图标与减少动态效果检查通过），Windows 原生界面测试 9/9 文件（116/116 项）通过，发布模式基准 5/5 通过，官网 21/21 与 `--preview` 构建通过，Windows 打包与权限/卸载/精简运行器校验通过；macOS 与 Linux 待 CI 验证 |

## 0.2.1 新增

| 项目 | 说明 |
| --- | --- |
| 外部导出工具（[#78](https://github.com/DejavuMoe/TypeDown/issues/78)） | `nsh.json` 的 `capabilities.process.execute` 仅精确白名单本机已安装的 `pandoc` 与 `weavon`（含 macOS 常见 Homebrew 绝对路径），不经由 shell、按参数数组传递；「偏好设置 → 导出」独立标签页提供工具探测、常用预设与自定义参数模板（最多 24 条），添加后进入「`≡` → 文件」菜单与命令面板，基于独立临时 Markdown 快照导出并原子替换目标文件。`verifyPackage` 断言打包后权限清单一致；本机未装 Pandoc/Weavon，执行层由单元测试（模拟运行器）与三端界面测试覆盖 |
| 关闭最后一篇文稿（[#77](https://github.com/DejavuMoe/TypeDown/issues/77)） | 关闭最后一篇文稿后不再自动新建无标题草稿，空白页提供新建、打开文件与打开文件夹入口及快捷键；没有文稿打开时，需要文稿的快捷键由应用接住并忽略，不再落给系统处理 |
| 拖放与命令行打开文件夹（[#74](https://github.com/DejavuMoe/TypeDown/pull/74)，由 catouse 提交；[#82](https://github.com/DejavuMoe/TypeDown/issues/82)） | 拖放文件夹到页面或启动时传入文件夹路径会直接在侧栏文件树中打开，不影响已打开的草稿；同时过滤 Windows 上 NSH 0.11.0 宿主透传的启动参数与 `dataDir` |
| CI 运行器缓存（[#76](https://github.com/DejavuMoe/TypeDown/issues/76)） | CI 的 Rust 运行器缓存键纳入 `rustc` 版本，Rust 升级后只重新编译一次 |

## 0.2.0 新增

| 项目 | 说明 |
| --- | --- |
| 连续的界面（[#75](https://github.com/DejavuMoe/TypeDown/pull/75)） | 十处从一个样子跳到另一个样子的地方改成连续的：查找跳转、正在读的那一行、快速打开一类的卡片、切换文稿和视图、文件树的改动、斜杠列表、查找条和链接卡片、图表和公式卡片、菜单、文件夹的开合。规则和每一处的时长见[桌面设计](design.md)。除快速打开一类的卡片和斜杠列表停的位置以外，比过的四十多张静止画面与 0.1.27 逐像素相同，亮暗两种主题都有 |
| 减少动态效果 | 上面各处和从脚注跳回正文都直接到位，不留淡入淡出 |
| 文件夹的开合 | 在 Windows 11 的打包应用里 45 秒随机开合 1,414 次，最多 10 个文件夹同时在动，约每秒 60 帧，最长一帧 39 毫秒，没有闪退 |
| 验证范围 | 界面测试在三个系统的 CI 上通过；动作的画面在 Windows 上逐帧看过，没有在 macOS 和 Linux 的真实桌面上看过 |

## 0.1.27 新增

| 项目 | 说明 |
| --- | --- |
| 阅读模式（[#71](https://github.com/DejavuMoe/TypeDown/issues/71)） | `F7`、左下角的书、「视图」菜单和命令面板。没有光标、标记和工具条，任何命令、按键和点按都改不了文稿，点按链接就跟随。用一篇含全部块类型的文稿逐条运行过所有命令，文件一个字节没变 |
| 正文宽度（[#69](https://github.com/DejavuMoe/TypeDown/issues/69)） | 默认是窗口宽度的一半，668 至 960 点，可固定为 560、668 或 960；图片不再限于 640 点；改变宽度时正在读的那一行留在原处 |
| 左下角的图标与字数（[#72](https://github.com/DejavuMoe/TypeDown/issues/72)） | 阅读、源码、专注、打字机和设置，打开着的换成主色；字数是右下角的一行小字，统计浮层和「字数统计」命令去掉 |
| 两栏的开合（[#70](https://github.com/DejavuMoe/TypeDown/issues/70)） | 滑进滑出约 0.3 秒，正文和文稿名同步，途中可以折返；每次按下只排版一次 |
| 文稿的圆点（[#73](https://github.com/DejavuMoe/TypeDown/issues/73)） | 名字左边一枚点，蓝是已打开，琥珀是未保存，红是与磁盘冲突，收起的文件夹显示里面最要紧的一种。由 lyeeo 在 [#9](https://github.com/DejavuMoe/TypeDown/issues/9) 提出 |
| 回到原处（[#65](https://github.com/DejavuMoe/TypeDown/issues/65)） | 重新启动后每篇文稿回到上次的光标和阅读位置，源码视图也一样；启动 40 篇的时间没有变化（20 毫秒）。由 lyeeo 提出 |
| 空行（[#66](https://github.com/DejavuMoe/TypeDown/issues/66)） | 文件里多余的空行显示在页面上，两个换行是一个空行，打开不改动文件；一千多次随机改动写出后读回都相同。2,000 段、每段之间五个空行的文稿打开从 33 毫秒变成 53 毫秒，没有多余空行的没有变化。由 lyeeo 提出 |
| 导出的 PDF（[#16](https://github.com/DejavuMoe/TypeDown/issues/16)） | 文字可以选中、复制和查找，网页链接、目录、标题和脚注可以点按；画面不变，35 页的文件多 0.3%。在 Chrome 和 Edge 里看过，用 PDFium、PDFKit、poppler、pdf.js 和 MuPDF 读过，没有在 Acrobat 里试过 |
| 导出里的数字（Linux） | 系统装了 Noto Color Emoji 时，数字、`#` 和 `*` 不再用表情字体排，宽度恢复正常，彩色表情照样显示；从 0.1.6 起就有。在 Ubuntu 24.04 容器里装上这个字体核对过 |

## 0.1.26 新增

| 项目 | 说明 |
| --- | --- |
| 跟随文件（[#58](https://github.com/DejavuMoe/TypeDown/issues/58)） | 没有未保存编辑的文稿在文件被别的程序改动后自己更新，只换改过的块，光标、阅读位置和撤销记录都留着，原来的内容进本地版本，不设开关。用随机改动核对过 7,083 次：169 次放弃后重建，其余的结果逐字节一致 |
| 按大小保留编辑会话（[#60](https://github.com/DejavuMoe/TypeDown/issues/60)） | 不在眼前的文稿合计保留约 48 MB，不再只留一篇。Windows 11 打包应用里依次打开 30 篇：每篇 9 KB 时 166 MB（之前 136 MB），每篇 100 KB 时 365 MB（之前 355 MB） |
| 成批解析（[#59](https://github.com/DejavuMoe/TypeDown/issues/59)） | 1,620 块的文稿打开从 162 毫秒降到 128 毫秒，另一份从 190 毫秒降到 157 毫秒；试验里测到的减半没有重现。解析器出错的块显示成原文，分隔线后面的空标题仍是标题 |
| AppImage 自带 GTK（[#23](https://github.com/DejavuMoe/TypeDown/issues/23)） | 在 Ubuntu 22.04、Debian 12、Debian 13、Fedora 和 Alpine 的容器里打开过，Ubuntu 22.04 上用 Fcitx 5 和 IBus 输入过中文，X11 和 Wayland（weston）都试过；真实桌面和独立显卡没有验证。文件从 20.9 MB 变成约 33 MB，不再带 `linux` 字样，旧版本用 zsync 更新到新文件核对过 |
| glibc 2.35（[#47](https://github.com/DejavuMoe/TypeDown/issues/47)） | Linux 的程序不再要求 2.39（上游 [#7726](https://github.com/longbridge/nsh/issues/7726)）。点开链接、更新后自动重启都在容器里走过 |

## 0.1.25 新增

| 项目 | 说明 |
| --- | --- |
| 内容特别多的文稿（[#53](https://github.com/DejavuMoe/TypeDown/issues/53)） | 打开前按文本估算，太重的用源码视图打开并说明原因；之前超过编辑器上限的会打开成空白页。上限来自 Windows 11 和 Debian 13 容器里的实测，基准里加了六种 |
| 没有打开的文件（[#54](https://github.com/DejavuMoe/TypeDown/issues/54)） | 提示写明文件名，留到关闭或转到别的文稿；几个文件合成一条 |
| 同步工具（[#55](https://github.com/DejavuMoe/TypeDown/issues/55)） | 只比较内容，不再比较修改时间：原样重写一遍的文件不算冲突 |
| 重启后的文稿（[#56](https://github.com/DejavuMoe/TypeDown/issues/56)） | 全部回来，不止前 32 篇；留下 200 篇时启动多约 80 毫秒 |
| 没有显卡的 Linux（[#57](https://github.com/DejavuMoe/TypeDown/issues/57)） | 改用 cairo 绘制，内存少约 80 MiB。在 Debian 13 和 Ubuntu 24.04 容器（X11、没有显卡）里核对过画面、内存和启动；虚拟机的 VirtIO、VMware 驱动只按内核接口写成，没有在真实的虚拟机里验证 |

## 0.1.24 新增

| 项目 | 说明 |
| --- | --- |
| 在文件树里移动（[#12](https://github.com/DejavuMoe/TypeDown/issues/12)） | 把文稿或文件夹拖到另一个文件夹、或它里面的任何一行上；拖到空处移到打开着的文件夹。会接收它的文件夹标出来，停在收起的文件夹上会展开，Esc 取消。「移动到…」按名字选，只用键盘就能完成。只移动文件，不改任何文稿的文字；未保存的编辑和本地版本跟着走，重名时另取名字，提示里可以撤销。没有自由排序：文件系统不记顺序 |
| 系统的对话框（[#7](https://github.com/DejavuMoe/TypeDown/issues/7)） | 打开文稿、打开文件夹都用系统的对话框，自绘的文件夹浏览器已删除；最近的文件夹在文件夹的 `⋯` 菜单和「已打开文稿」旁的菜单里。另存为和导出从文稿所在的文件夹开始。在 Windows 11 打包应用里走过打开、另存为和取消；在 Ubuntu 24.04 容器的 X11 上，打开和保存都经过桌面门户，没有门户时用 GTK 自己的，两种情形打开的文件都进入系统的最近文件 |
| 大纲的开关（[#13](https://github.com/DejavuMoe/TypeDown/issues/13)） | 在右上角，挨着窗口按钮，大纲栏打开和收起时位置不变；左下角的胶囊只剩源码和设置 |
| 托盘（[#14](https://github.com/DejavuMoe/TypeDown/issues/14)） | 「关闭窗口时」：退出（默认），或留在托盘、macOS 的菜单栏。菜单里有打开、新建、最近的五篇和退出。在 Windows 11 打包应用里核对了图标、菜单、收起、点图标和再启动一次；在 Ubuntu 24.04 容器里用一个最小的托盘程序核对了 Linux 的注册、菜单和点击。macOS 的菜单栏和真实的 Linux 桌面没有验证 |
| 再启动一次 | 窗口回到最前，最小化时也一样；之前要自己去找窗口 |

## 0.1.23 新增

| 项目 | 说明 |
| --- | --- |
| 回车键（[#37](https://github.com/DejavuMoe/TypeDown/issues/37)） | 「偏好设置 → 通用 → 回车键」：默认另起一段；选「换行」时，正文和引用里的回车在文件里只写一个换行符，空行上再按一次另起一段。列表、标题、表格、代码块和 `$$`、围栏、`[TOC]` 不变，换行之后照样可以用 `- `、`## `、`> `、`---` 和 `/` 开始新的块，一次回车撤销一步，导出按行显示。在 Windows 11 打包应用里核对过存下的文件 |
| Linux 上的 GTK 主题（[#42](https://github.com/DejavuMoe/TypeDown/issues/42)） | 用户目录里的 GTK 主题不再盖住光标、公式和元数据的编辑框与窗口圆角（上游 [#7662](https://github.com/longbridge/nsh/issues/7662)）。在 Debian 13 容器里装上 Orchis 主题，打包应用的画面与没有主题时逐像素相同；真实桌面没有验证 |

## 0.1.22 新增

| 项目 | 说明 |
| --- | --- |
| 开头的整块内容（[#39](https://github.com/DejavuMoe/TypeDown/issues/39)） | 文稿以 front matter、目录、公式或分隔线开头时，光标从它后面的第一行开始；之前那一块处于选中状态，第一个按键会把它替换掉。整篇只有这类内容时，末尾补一个可以写字的空行，空着就不写进文件 |
| 撤销与打开的卡片（[#41](https://github.com/DejavuMoe/TypeDown/issues/41)） | 正文被撤销或以别的方式改动后，打开着的公式、图表、HTML 和 front matter 跟着更新，不再把旧草稿写回去；还没提交的输入保留 |
| 跟着光标（[#40](https://github.com/DejavuMoe/TypeDown/issues/40)） | NSH 不会滚到还没排版的位置（上游 [#7603](https://github.com/longbridge/nsh/issues/7603)），光标离开画面后由 TypeDown 把页面带过去。在 Windows 11 打包应用里用 60、100、250 和 400 段的文稿按 `Ctrl+End` 核对过 |
| 源码视图（[#35](https://github.com/DejavuMoe/TypeDown/issues/35)） | 字体、字号和行高与正文一致，代码、表格、公式和 front matter 用代码字体。切换时保留焦点和阅读位置（[#10](https://github.com/DejavuMoe/TypeDown/pull/10)，由 catouse 提交），页首仍是页首 |
| 快速打开（[#36](https://github.com/DejavuMoe/TypeDown/issues/36)） | 一次找名字和内容：文件夹任何一层的文稿名，和每篇最多三行命中的文字 |
| 展开的文件夹（[#11](https://github.com/DejavuMoe/TypeDown/issues/11)） | 重启后仍然展开 |
| 嵌套的脚注（[#15](https://github.com/DejavuMoe/TypeDown/issues/15)） | 引用和列表里的脚注定义显示成安静的一行，就地编辑，写回时保持原来的缩进和 `>` |
| 英特尔 Mac（[#30](https://github.com/DejavuMoe/TypeDown/issues/30)） | 在 Apple 芯片的机器上交叉打包，在 GitHub 的英特尔 Mac 上打开过示例文稿；第一次应用内更新没有验证 |
| NSH 0.11.0（[#33](https://github.com/DejavuMoe/TypeDown/issues/33)） | 删掉输入法、Alt 快捷键和嵌套提示的三处绕行。macOS 上排版时给出的焦点仍会丢失（[#29](https://github.com/DejavuMoe/TypeDown/issues/29)，由 catouse 在 Mac 上查明），那处绕行保留 |

## 0.1.21 新增

| 项目 | 说明 |
| --- | --- |
| 闪退 | 快速展开、收起多层文件夹并切换文稿时应用突然关闭（Windows 记为 0xc0000409）。NSH 靠展开栈让途中被收起的行停止计算，而 Windows 和 macOS 的运行器从 0.1.0 起按 `panic=abort` 编译，在那里直接中止；改为 `panic=unwind`。0.1.10、0.1.16、0.1.20 的四份崩溃转储停在同一行（`nsh-base` 的 `tree.rs`）。 用一份每 25 毫秒开合一次文件夹的压力版应用包对照：旧运行器 7 次启动都在 7 秒内崩溃，新运行器 4 次分别运行 45 到 60 秒，最长一次开合 2,000 次以上，没有退出。代价是 `TypeDown.exe` 从 19.9 MB 到 30.3 MB。 macOS 的运行器用同一个编译参数，由成品核对，没有在 Mac 上复现 |
| 正文里的输入框 | 编辑 front matter、公式、图表、HTML、图片的 Markdown 或代码语言时调整窗口大小，焦点留在输入框里；之前正文会在重新布局时拿走焦点，下一个按键可能替换掉整段 front matter |
| 打开单个文件（[#8](https://github.com/DejavuMoe/TypeDown/issues/8)） | 「打开…」（`⌘O`、`Ctrl+O`、侧栏的文件夹图标、`≡` 菜单）的面板在文件夹后面列出 Markdown 文稿，点一下只打开这一篇，不换文件夹；没有打开文件夹时从当前文稿所在的文件夹开始。快速打开只留 `⌘P`、`Ctrl+P` |
| 选中文字 | 格式工具在选区停 220 毫秒（松开鼠标后 60 毫秒）才出现，拖动途中不出现，也不在光标处展开 Markdown，下面的文字因此不动；行内代码的底色改为 5% 的墨色，选区连续地盖过它 |
| 侧栏和页面同一层 | 文件侧栏与正文同为 `background`，朝向正文的一侧是 1 点细线，与大纲对称；不再向系统要背景材质，`supportsBackdrop` 删去。侧栏开关在侧栏顶部右端，收起后在 `≡` 右边；左下角的胶囊只剩大纲、源码和设置，开合时不动。正文宽度不变时 180 毫秒滑到新位置，要重新折行或减少动态效果时直接换位。两栏都打开时都留着，正文变窄。在 Windows 11 打包应用里逐帧截图核对：滑动途中每 16 毫秒左右一帧，没有先闪到终点的帧 |
| 文件夹的菜单 | 文件夹名字旁的五枚图标收成 `+` 和 `⋯`，`⋯` 与名字上的右键菜单是同一个，加入「打开…」「退出文件夹」「显示非 Markdown 文件」。`list-filter.svg` 不再使用，已删除，共 61 个图标 |
| 侧栏提示 | NSH 0.10.1 把嵌套元素的提示一起显示（上游 [#7086](https://github.com/longbridge/nsh/pull/7086) 已修复，还没有稳定版）；文稿行自己不再带提示，只有图标和名字显示路径 |
| macOS 回到正文 | 带 front matter 的文稿从源码视图回来时，焦点等排版之后再给；之前 AppKit 会拒绝，接着输入的字丢失 |
| Linux 窗口圆角（[#2](https://github.com/DejavuMoe/TypeDown/issues/2)） | `scripts/linux-ime.c` 加一条优先级更高的样式，圆角外不再铺主题底色。在 Debian 13 容器（X11、picom）里用打包应用核对过四角外的像素；真实桌面没有验证 |
| 胶囊 | 左下角的工具和右下角的字数是始终可见的磨砂玻璃：细边、阴影和高光不随指针出现 |
| 元数据 | front matter 不再着色；阅读和编辑是同一个输入框，点按时不变色也不移动 |
| 查找栏与字数 | 展开替换时箭头保持 28 点高；字数浮层去掉全文的字数、字符、行数和预计阅读，有选区时显示选区统计 |
| Linux 图标（[#2](https://github.com/DejavuMoe/TypeDown/issues/2)） | 从源码运行留下的开发用启动项让 Dock 显示齿轮；AppImage 和 deb 都会清掉它，用户自己写的启动项不动。在 Ubuntu 26.04 容器里用同样的启动项复现并验证；真实的 GNOME Dock 没有验证 |
| Linux deb 包（[#2](https://github.com/DejavuMoe/TypeDown/issues/2)） | 15.8 MB，依赖系统的 GTK 4.14 或更新版本，随归档和 AppImage 一起发布；不会自己更新。在 Ubuntu 26.04 容器里安装并打开过 |

## 0.1.20 新增

| 项目 | 说明 |
| --- | --- |
| 标题级别（[#4](https://github.com/DejavuMoe/TypeDown/issues/4)） | 光标在标题里时，左侧页边对着第一行显示 `H1` 到 `H6`，引用和列表里的标题也显示在页边；专注模式下不显示。三种纸张和 680 点的最窄窗口在 Windows 上验证 |
| 自定义字体（[#6](https://github.com/DejavuMoe/TypeDown/issues/6)） | 换到预设再换回「自定义」，之前填的字体还在，重启后也在；正文与代码各记一份 |
| AppImage 更新信息（[#5](https://github.com/DejavuMoe/TypeDown/issues/5)） | 镜像内写入 `gh-releases-zsync` 更新信息和 `X-AppImage-*` 字段，版本取自 `nsh.json`，发布多一个 `.AppImage.zsync`。用 `zsync` 0.6.2 从 0.1.19 的 AppImage 出发，对本机打的包实测：下载后逐字节一致，复用约 20%。发布后用 AppImageUpdate 在 Debian 13 上从本机打的、带更新信息的 0.1.19 升级到 0.1.20：能发现新版本，结果与发布的文件一致，复用约 20%。0.1.19 发布的 AppImage 没有更新信息，要手动更新一次；AppManager 没有实测 |

## 0.1.19 新增

| 项目 | 说明 |
| --- | --- |
| Linux 输入法（[#1](https://github.com/DejavuMoe/TypeDown/issues/1)） | Fcitx 5 把拼音显示在候选窗里（关闭「在程序中显示预编辑文本」）时，退格、回车和方向键先交给输入法。在 Debian 13 容器（Xvfb、Fcitx 5 拼音、X11）里用 0.1.18 复现，用新包复测：候选窗模式、内嵌模式、查找框和关闭输入法时都正确。Wayland 和真机没有验证 |
| Linux AppImage（[#2](https://github.com/DejavuMoe/TypeDown/issues/2)） | 20.5 MB 的单个文件，与归档同时发布，用系统的 GTK 4.14 或更新版本，不会自己更新。在 Debian 13 容器（Xvfb）里验证了 FUSE 挂载、无 FUSE 解包、带空格文件名的打开、从启动项打开；真实桌面和其他发行版没有验证 |
| Linux 的 Alt 快捷键 | 只带 Alt 的方向键、Home 和 End 每次按下都有效（之前隔一次失灵，0.1.18 的移动段落也受影响）。在 Ubuntu 24.04（GTK 4.14）和 Debian 13（GTK 4.18）容器里各按六次验证 |
| 后退与前进 | `Alt+←`、`Alt+→`（macOS 为 `⌘[`、`⌘]`）和鼠标侧键，退回大纲、目录、链接、脚注或查找跳转之前的位置。源码视图里的查找不留位置 |
| 目录 | `[TOC]` 显示成可点击的目录，导出 HTML、PDF、长图和纯文本时一并支持 |
| 大纲 | 右键折叠到某一级；边缘可拖动，双击放下最长的标题；当前标题只用墨色，不再加粗，刚好放得下的标题不会因此被截断；刚打完字就点大纲也不会差一个字 |
| 滚动条 | 平滑跳转途中拖动滚动条不再被拉回 |
| 字数 | 正文与源码两种视图同一口径 |
| 胶囊 | 图标和字数不再是 60% 不透明，浅色主题的对比度从 2.4:1 到 5.0:1 |

**测量**　Windows 11，打包应用的隔离副本，锁屏状态，用 `PrintWindow` 轮询像素，每组四次取中位数：从启动进程到键入的字母画出来，空文稿 480 毫秒，示例文稿 395 毫秒，10 万词的长文 584 毫秒。每份文稿连按 40 键，按键到画出的上限（含约 16 毫秒一次的抓取）示例文稿 P50 51、P95 68 毫秒，长文 P50 51、P95 73 毫秒，与文稿长短无关。静置 10 秒的处理器占用是单核的 0 至 0.5%。文件缓存是热的；冷盘启动和解锁状态没有测。长文只比短文多约 0.2 秒，所以不做首屏优先。

## 0.1.18 新增

| 项目 | 说明 |
| --- | --- |
| 官网与镜像 | `https://typedown.wz.io`，英文、简体中文、繁体中文和日文，按浏览器语言跳转，其他语言用英文；提供最新版本的安装包、增量补丁和带签名的清单，每次发布成功后由 CI 更新 |
| 更新来源与频率 | 先问镜像或 GitHub，连不上时改问另一个；自动检查默认关闭，可选每次启动、每天、每周、每月 |
| 增量更新 | 每次发布带上一版到这一版的补丁，用不上时下载完整归档 |
| 文件树 | 再次展开文件夹时第一行立刻出现 |

**未验证**　从真实镜像下载并替换：镜像随 0.1.18 的发布第一次上线，用户能从它收到的第一次更新是 0.1.18 到下一个版本。补丁只实测了生成，没有实测套用。

## 0.1.17 新增

| 方向 | 新增内容 |
| --- | --- |
| 带签名的自更新 | 用 NSH 的 `nsh/updater`（原计划的「可选的带签名自动更新（Decision 4A）」）。`nsh.json` 的 `updater` 写着 `github: "DejavuMoe/TypeDown"` 和公钥 `ZuVGFtGG9K4oW5zUwuAy9sv3Pue9LCQDX8MSqYmv904=`。应用读最新发布的 `latest.json`，只在 `latest.json.sig` 是这把公钥的 Ed25519 签名时接受，只提供更新的版本，替换前核对归档的大小和 SHA-256。应用的代码指不出别的来源，不需要新的授权：`capabilities.json` 不变；`verifyPackage` 另外断言包里的 `nsh/assets/nsh-updater.json`（id、版本、build、GitHub 仓库、公钥） |
| 更新的界面 | 全在 TypeDown 自己的纸面界面里，没有系统对话框，不用 `promptForUpdate`。「偏好设置 → 关于」里一枚「检查更新」；已是最新时写一行淡淡的「已是最新版本」；有新版时，两条细线之间是「新版本 x.y.z」、更新说明（界面语言，最多 12 行）和「安装并重启」「退出时安装」「跳过此版本」，没有「稍后」，离开这一页就是稍后。下载时是一条细进度线、百分比和「取消」；选了「退出时安装」后写「退出 TypeDown 时安装」，旁边是「现在重启」。装在只有系统能写的位置（`canInstall` 为假）时按钮是「前往下载页」，打开发布页。检查或下载失败时用一行字说明，一切保持原样。找到新版本时，左下角胶囊里的设置工具和「关于」标签上各有一个强调色的小圆点，页面上不显示任何东西 |
| 联网与隐私 | 不点「检查更新」就不向网络要任何东西。「偏好设置 → 通用 → 网络与隐私」新增「启动时检查更新」，默认关闭；跳过的版本启动时不提示，主动检查时仍显示。这是联网的第三种用途；更新的请求不经 `capabilities.network`，只读发布清单、签名、更新说明和归档，不发出任何关于用户的信息。`AGENTS.md`、两份 README 和用户手册的联网说明一起改了 |
| 重启不丢字 | 为更新而重启和退出走同一条路：先给未保存的文稿写检查点并保留会话（`w.quit(leave)`），未保存的文字在更新后恢复 |
| 发布产物 | `nsh package` 还会留下按 NSH 命名 `TypeDown-<版本>-<系统>-<架构>` 的更新归档，Windows 上与便携 ZIP 是同一份字节。发布共八个文件：`TypeDown-<版本>-macos-aarch64.tar.gz`、`TypeDown-<版本>-windows-x86_64.zip`、`TypeDown-<版本>-windows-x86_64-setup.exe`、`TypeDown-<版本>-linux-x86_64.tar.gz`、`latest.json`、`latest.json.sig`、`notes.zh.md`、`SHA256SUMS.txt`，文件名里不再有 `v`。`release.yml` 用 `node scripts/nsh.mjs manifest <文件夹>` 和 Actions 密钥 `NSH_UPDATER_KEY` 签清单；没有密钥（派生仓库）时只发布归档，其应用找不到更新。打包本身不需要私钥。更新说明和发布正文放在 `release/<版本>.md`（英文）和 `release/<版本>.zh.md`。0.1.16 及更早的版本没有更新功能，要手动更新一次 |
| 文件树 | 展开子文件夹时前几行不再空一下：一个文件夹的行只生成一次，列出的内容不变就沿用（`src/workspace.ts` 的 `items()` 缓存），重新列出后发现没有变化的文件夹不去动文件树。有用户反映反复展开时应用崩溃，Windows 在运行器里记下了异常 0xc0000409；这次崩溃测试时没有复现，与它同时出现的行的反复重建已经去掉 |
| 退出文件夹 | 把这个文件夹里的文稿一并关闭：没改过的直接关，改过的先用关闭文稿的那张卡片问是否保存，取消则文件夹保持打开；文件夹之外的文稿留着 |
| 没有文件夹的侧栏 | 「已打开文稿」下面不再有一行「打开文件夹…」，打开文件夹只有「已打开文稿」标题旁的文件夹图标这一条路 |
| 显示文件的开关 | 「只显示 Markdown 文件 / 显示非 Markdown 文件」的图标从 `files`（读起来像「复制」）换成 Lucide 的 `list-filter`。`resources/lucide/files.svg` 删除，新增 `list-filter.svg`（lucide-static 1.94.0，线宽 1.75），共仍是 62 个 |
| 运行日志 | 「偏好设置 → 通用 → 诊断 → 记录运行日志」，默认关闭，打开后有「显示日志文件」。`src/log.ts` 在应用数据目录里写 `typedown.log`（Windows 上是 `%APPDATA%\com.packr2.typedown`）：时间、按编号记的命令、只有名字没有路径的文件和文件夹、更新状态、带调用栈的警告和错误，从不记文稿内容；只留最近的 256 KB，每行写下约 40 毫秒后落盘，使崩溃之前发生的事已在盘上；不发送到任何地方。它记不下运行器自己的原生崩溃信息 |
| 小修 | 就地打开的源码框（HTML 块、图表、脚注、元数据）不再带自己的滚动条（`scrollbar={false}`）；「外观 → 字体」里代码字体的样句换成 `function save(note) { return note.path }` |

NSH 仍是 0.10.1。

**未验证**　真实的 GitHub 更新源和真实的密钥：0.1.17 的发布本身第一次用到它们，用户能收到的第一次更新是 0.1.17 到下一个版本。macOS 和 Linux 上的替换只有 CI 的打包，没有实机验证。

## 0.1.16 新增

| 方向 | 新增内容 |
| --- | --- |
| 窗口布局 | 左上角只有 `≡` 菜单（`shell.tsx` 的 `Tools`），专注模式也只留它。文件侧栏开关、大纲开关、源码和偏好设置四个工具并排浮在窗口左下角的一枚玻璃胶囊里（`Dock`，testID `dock`）：圆角，32 点高，离底边 12 点，半透明，14 点背景模糊和细边，指针或键盘焦点到来之前 60% 不透明，专注模式收起它，侧栏底部留出 48 点给它。图标只有一种样子，不靠底色表示状态。字数回到窗口右下角，在同样的玻璃胶囊里（`Status`），静止 60% 不透明，悬停时完全显示；大纲栏打开时落在大纲栏底部，那里留出 48 点；统计浮层和打字机模式的标记都在这枚胶囊里，专注模式收起它。侧栏最窄 224 点（原 188 点） |
| 滑动的选中底色 | 一块底色在选项之间滑动：`≡` 菜单的分页标签和偏好设置的分类列表用 NSH 原生 `Tabs` 的指示条（原生弹簧动画）；`≡` 菜单、表格菜单和文件菜单的行共用一块底色，停在指针或方向键所在的行；大纲列表头部有一枚圆角底，200 毫秒滑到正在读的章节，各行相距 2 点（行距 32 点、行高 30 点），滑动的底和悬停底不会相碰。减少动态效果时都直接换位。偏好设置的分类列表不再有选中行左边 2 点的竖条 |
| 侧栏与文件树 | 侧栏里没有最近文件夹的列表（打开文件夹与否都一样）：没有文件夹时列出已打开的文稿和一行「打开文件夹…」。最近的文件夹（最多八条）以小标签放在文件夹浏览器里，末尾的「清空」只清空这份列表，不碰任何文件；单条移除和最近文件夹的右键菜单已去掉。双击文件夹或在文件夹上按 Return 只展开或收起，不再把它变成工作区的根（修复：以前双击子文件夹会替换已打开的文件夹）。文件夹标题行和文件菜单里的「新建」图标由 `file-plus` 换成 Lucide 的 `square-pen`（前者比相邻图标窄），图标仍是 62 个，都取自 `lucide-static` 1.94.0，线宽 1.75。文件树和「已打开文稿」里当前的一行只有柔和的圆角底，左边没有色条或标记。列出一个文件夹之后，再往下预读它最多 48 个子文件夹的一层，展开子文件夹时行立刻就在，不会先空一下 |
| 行内语法展开 | 光标在粗体、斜体、删除线、高亮、下划线、行内代码或链接里（或贴着边）时，这一段的 Markdown 标记就地以淡墨显出，拼写照文件（`__` 和 `_` 不改）。显示期间是真实字符，可以直接改（改链接地址、删星号去样式），光标离开后重新读成 Markdown。显示和隐藏不是编辑：文稿保持干净，撤销不停在上面，保存、复制、导出取放定后的树。选区来自外部、查找条打开、输入法组字时不展开；光标在一段之前停在开头标记前，在一段的末尾、样式还开着时停在结尾标记前（接着打字仍是这个样式，`Ctrl+B` 后键入 `Hello` 得到 `**Hello**`），手打完结尾标记之后留在标记后面（接着打的是普通文字）；在展开的一段里按 Return，两行都照看到的样子保留，不留下标记字符；命令按写下来的文字作用。实现是新模块 `src/syntax.ts`（`createSyntax`、`settled`、标记 `mdMarker`、事务来源 `plugin:typedown-syntax`），接在 `markdown.ts` 和 `shell.tsx` 里 |
| 源码视图着色 | Markdown 标记（`#`、围栏、列表符号和任务框、`>`、`**`、`__`、`~~`、`==`、`*`、反引号、链接和图片的括号与地址、脚注引用、HTML 标签、元数据围栏）用次要墨色，标题文字用粗体，没有别的颜色。由 TypeDown 自己的 TypeScript（`src/source.ts` 的 `sourceMarks`）计算，不用宿主着色；超过 256 KiB 或标记超过 6000 个时保持纯文本；编辑后 160 毫秒重算 |
| 脚注与元数据 | 脚注标签画在基线上方；点按脚注定义，光标落在同一行里修改，没有带边框的输入框，页面不跳，文字也不再在打开的一刻下沉 2 至 3 点（输入框按行高与字体自身高度之差的一半上移，高度由 `notes.tsx` 的 `Faces` 在窗口层量出；Windows 11、2 倍缩放下无衬线 17 点、衬线 17 点、无衬线 24 点和衬线 13 点都与显示的文字相差不到 0.5 点）。定义里的链接和正文里的一样，按住 `⌘`（macOS）或 `Ctrl`（其他系统）才打开，直接点按链接像点按这条脚注的其他文字一样进入编辑。YAML、TOML 元数据没有标题行、不折叠、不列摘要，是一块安静的等宽文字，键名带色，点按就地修改 |
| 行内 HTML | 一行里成对的 HTML 标签读成标签之间文字的样式，不再显示成字面标签（`<abbr title="…">**Dejavu Moe**</abbr>`、`<kbd>Ctrl</kbd>`、`<sub>`、`<sup>`、`<small>`、`<span …>`）：`kbd`、`code`、`samp` 为等宽字加淡底，`abbr` 和 `ins` 为点状下划线，`u` 为下划线，`s` 和 `del` 为删除线，`b` 和 `strong` 为粗体，`i`、`em`、`cite`、`dfn`、`var` 为斜体，`mark` 为高亮，`small`、`sup`、`sub` 为较小的字。光标进入时两侧的标签像 `**` 一样显出，可以直接改写，文件里的标签逐字保留。单个标签（`<br>`）、不成对的标签、空的一对和自闭合标签仍是文字。原生编辑器在自定义样式里不能抬高或压低文字，所以 `sup` 和 `sub` 只是变小。导出 HTML 时 `abbr b cite code del dfn em i ins kbd mark q s samp small span strong sub sup u var` 里的成对标签写成同名元素，除 `title` 外不带属性，其他成对标签写成转义后的文字；纯文本导出去掉成对的标签 |
| 图片卡片 | 点按图片（或远程图片被关闭、读不到时的标签），图片下方浮出一张小卡片，写着它的 Markdown `![说明](地址 "标题")`，可直接改写，页面上的东西都不移位。Return、Esc 或点按别处关闭卡片并把写下的文字读成图片：文字没有写出图片时图片不变，清空文字则删掉图片。点按图片不再弹出看大图 |
| 强调色 | 浅色主题的强调色是 `#3A62A8`（原 `#2563EB`），深色主题是 `#8FB4E8`（原 `#60A5FA`） |
| 小修 | 悬停链接只出一个地址提示；引用块竖线与文字行等高；去掉点按图片的看大图；编辑中的脚注定义没有高亮底色；表格上方的空白与下方相等；代码块的复制按钮复制后只换图标，旁边不写「已复制」（无障碍标签照旧变化）；字数浮层里专注和打字机两行不再显示 `F8`、`F9`（快捷键照常可用，仍列在偏好设置的快捷键和 `≡` 菜单里）；滚动条在原处淡入淡出，不横向滑动；同一张截图隔多久再贴进没有文件夹的文稿，用的都是原来那个文件 |
| 命令面板与菜单 | 面板左边没有空列，只有已勾选的命令在标签后画一枚对勾；不再列文字格式、段落和表格命令（它们在 `≡` 菜单、选区工具、斜杠菜单、表格工具条和快捷键里）。「插入图片…」在源码视图里也可用 |
| 偏好设置 | 选中的主题卡只在样张外画一圈墨色描边；各组设置不套白底圆角框，行排在纸面上用细线分隔；正文和代码字体的样张同一字号和次要墨色；步进器宽 124 点；分段选择的滑块比轨道内缩 3 点（原 2 点） |
| 文件夹浏览器 | 常用位置是平的图标加名字，最近的文件夹（最多八条）是小标签，末尾有只清空这份列表的「清空」，没有凸起的底块；列表没有白色外框；底部只写 Markdown 文稿的数量，路径只在面包屑里 |
| PDF | 每页的图写成 8 位 `DeviceRGB`（灰度页 `DeviceGray`），Flate 加 PNG 预测器；画布的透明通道从已过滤的行里丢掉，不必先反过滤。原先带透明通道的页用 `DeviceN` 加 PostScript 函数，查看器每次重绘逐像素求值，是此类文件在 Chrome 里滚动慢的原因。对象数从 `6 + 3 × 页数` 变成 `4 + 3 × 页数` |
| 图片与内存 | 图片先读尺寸（`Image.getSize`）再挂载，宿主只按最终的盒子解码一次，不再先按 16:9 占位、再按真实比例各解码一次。Windows 隔离副本里，一篇有二十张 2400 × 1500 PNG 的文稿滚到末尾，私有工作集 384 MB（0.1.15）降到 321 MB（0.1.16）；刚打开时 180 MB 对 168 MB |
| 基准 | 新增一项（发布模式）：3,000 段带样式的段落（291,778 个 UTF-16 单位）里，光标进出一段 P50 0.25 毫秒、P95 0.66 毫秒，在展开的段里输入 P50 0.08 毫秒、P95 0.10 毫秒（三次的中位数） |

NSH 仍是 0.10.1，2026-12-21 核对时它是最新的正式版（之后只有 nightly）。

**未做 / 留待以后**　图片内存里剩下的部分是原生宿主的已解码图片缓存，应用没有接口去收紧它，需要 NSH 一侧提供限额的接口（换成六十张这样的图片时升到 400 MB 附近就不再增长）。PDF 在 Chrome 查看器里的翻页耗时没有测量，只改了结构。行内的 `<sup>` 和 `<sub>` 只是变小的字：原生编辑器在自定义样式里不能抬高或压低文字。


## 0.1.15 新增

| 方向 | 新增内容 |
| --- | --- |
| 图标 | 62 个 Kubai Line 图标换成 [Lucide](https://lucide.dev/icons/)（ISC 许可）的 62 个本地 SVG，取自 npm 包 `lucide-static` 1.94.0，图标名不变，线宽统一为 1.75，去掉注释和 `class` 属性；放在 `resources/lucide/`，附 `resources/lucide/LICENSE`（ISC 正文，加 Lucide 沿用自 Feather 的那部分图标的 MIT 声明），`resources/kubai/` 已删除。「关于」页写「图标 Lucide」。去掉装饰性的图标动效：设置齿轮不再在悬停时转 30 度，保存时未保存圆点不再闪动；保留折叠箭头随展开转向、复制图标和对勾互换、按下时的缩放 |
| 工具坞 | 四枚图标：文件侧栏、大纲、源码，以及右端的设置。三枚开关并排，没有间隙（各 28 点）。开着的开关不再垫底色块，用正文墨色画，关着的用淡墨色，底块只在悬停和按下时出现 |
| 查找入口 | 查找不在工具坞里，用 `⌘F` 或 `Ctrl+F`、或从 `≡` 菜单打开，查找条仍在页面右上角 |
| 滚动条 | `App.tsx` 里一次 `Scrollbar.setTheme` 管整个应用：平时隐藏，滚动时淡入（120 毫秒），停止后约 0.9 秒淡出（320 毫秒）；4 点宽的圆角细线，墨色 25% 不透明（指针在其上时 40%），离边缘 3 点，滑块最短 36 点。Windows 11 打包应用里，页面的滚动条贴着正文画布的右缘，静止时不显示 |
| 源码视图 | 关掉光标所在行的淡色底带和缩进参考线（`activeLine={false} indentGuides={false}`） |
| 大纲跳转 | 在页面上滚动滚轮或触摸板会取消途中的平滑跳转（`onWheel={cancelReach}`），之后至多三次的校正不再把视图拉回目标；拖动滚动条滑块不取消跳转，还没有处理 |
| 开发约束 | `AGENTS.md` 记下 Lucide 是图标来源；交互规则（直观的操作不写提示文字、不加不必要的开关、说明文字不放进白色圆角框、只用 TypeDown 自己的纸面界面）；发布顺序（只推 `master`，等 `ci.yml` 在 macOS、Windows 和 Linux 上全部通过，再创建并推送带注释的标签）；跨平台界面测试不写死某个系统的像素偏移。NSH 仍是 0.10.1，2026-12-21 核对时它是最新的正式版（之后只有 nightly） |

## 0.1.14 新增

| 方向 | 新增内容 |
| --- | --- |
| 窗口外框 | `usesCustomFrame` 在 Linux 和构建号小于 22000 的 Windows 10 上为真，macOS 和 Windows 11 为假；Windows 的构建号在窗口挂载前从 `ntdll.dll` 的 PE 头读出，最多等 100 毫秒，失败就用系统外框，没有新增授权。偏好存储的 `frame`（`custom` 或 `native`）可强制外框，供验证使用 |
| 自绘窗口 | 无边框透明窗口，Shell 带 10 点圆角和 1 点细边框；八个缩放区（边 5 点、角 10 点）、顶栏拖动区、最小化、最大化（还原）和关闭三枚按钮在最右一条顶栏的右上角；最大化或全屏时去掉圆角和边框。不支持背景特效的系统上侧栏是不透明底色 |
| 底线与右栏 | 展开的工具坞底部留 12 点，与浮动的工具坞和字数胶囊对齐；右侧大纲栏左边一条 `border` 色 45% 的细线；没有标题时只写一行淡淡的「暂无大纲」 |
| 图标 | 新增最小化、最大化和还原，共 62 个本地 SVG |

## 0.1.13 新增

| 方向 | 新增内容 |
| --- | --- |
| 图片不抖动 | 已读到的原图尺寸记在最多 256 条的 LRU 表里，正文图片和 HTML 里的图片共用；图片可用宽度只在跨过 640 点或窗口窄于它时才变，开合侧栏、大纲不再让图片回到占位再跳动 |
| 侧栏 | 没有文件夹时没有说明卡片：「已打开文稿」标题旁是新建和打开文件夹两枚图标，下面是最近的文件夹（最多八条），一个都没有时才留一行「打开文件夹…」。文件夹标题行的五枚按钮缩成 24 点，名字更宽 |
| 去掉说明文字 | 图表、公式、HTML、脚注和元数据平时没有标记、徽章、铅笔按钮，编辑时没有「源码」标题和关闭提示，只换成略深的底色；链接提示只写地址，只在外部链接被关闭时多一句「已在设置中关闭」；统计在没有选区时不列「选区」；偏好设置里去掉重复的说明，快捷键页的提示缩成一行 |
| 查找与替换 | 条宽 460，左列是展开替换的箭头，右列两行的输入框左缘对齐，「替换」「全部」在第二行末尾 |
| 代码语言 | 列表每种语言一行，只显示规范名，别名照样能输入；`pytho` 只列 `python`。复制按钮在启动与开合侧栏后补量位置（120、350 毫秒各一次），卸载时取消 |
| 整块 HTML | `div`、`center`、`details`、`figure`、`header`、`section`、`table`、`blockquote`、`p` 的容器中间有空行也读成一块（最多向下看 200 行，容器里是 Markdown 时不合并，闭合不上就照旧分块）；`style="text-align:…"` 与 `align` 同样对齐，并传给里面的段落和图片；原文逐字保留。两份 README 的页首因此改成纯 HTML 容器 |
| 图片存放 | 粘贴的截图不再强迫先保存：草稿、单独打开和文件夹以外的文稿存进 TypeDown 数据目录的 `temp-images/`，不自动清理，也不在文稿旁建 `assets/`；文稿在所开文件夹里时按「偏好设置 → 通用 → 文稿 → 文件夹内图片」存进 `assets/`（默认）、同名的 `文稿.assets/` 或保持原路径 |
| 测试 | 共 302 项无界面测试和 47 项原生 UI 测试，比 0.1.12 多 15 项和 2 项 |

## 0.1.12 新增

| 方向 | 新增内容 |
| --- | --- |
| 窗口外观 | 文件侧栏是一整条通高的侧栏，和正文之间没有分栏线。顶栏只剩 `≡` 菜单、居中的文稿名（点按改名）和系统窗口按钮。大纲栏去掉标题文字和图标，顶部留一段空的顶栏。字数胶囊在窗口右下角，永远只占一行 |
| 工具坞 | 左下角五枚图标：文件侧栏、大纲、查找、源码，以及右端的设置。文件侧栏收起后变成浮在窗口左下角的小条，图标位置不变。专注模式收起它 |
| 偏好设置 | 从六个分类瘦成通用、外观、快捷键、关于四个。「写作与隐私」并进「通用」的「网络与隐私」；「导出」分类删除，导出模板每次都问，选过的记为下次的起点，本地图片每次询问是否嵌入；会话恢复一直开启；字体只剩正文和代码，标题跟随正文；「显示隐藏与构建目录」移到文件夹标题行的菜单里，「显示全部文件」留在文件夹标题行的按钮上 |
| 快捷键 | 重新打开已关闭文稿、复制为 Markdown、导出 PDF、导出可打印 HTML、复制段落、插入脚注、行内公式、添加中西文间距和重置字号默认不再占组合，仍可在命令面板、菜单里执行，或自行绑定 |
| 控件与动效 | 30 点高的按钮、7 点圆角、196 点宽的分类栏，带 `pt` 单位的步进器，等宽无边框的快捷键提示。悬停、按下和面板出现的过渡为 130 至 170 毫秒，设置齿轮悬停时转 30 度；系统减少动态效果时，所有 `transition` 都带 `motion-reduce:transition-none` 一并取消 |
| 图标 | 新增 `indent`（大纲），去掉不用的 `table-of-contents` 和 `panel-right`，59 个本地 SVG 均已导入并渲染 |
| 测试 | 共 287 项无界面测试和 45 项原生 UI 测试，比 0.1.11 多 3 项和 2 项，随新的界面外壳调整 |

## 0.1.11 新增

| 方向 | 新增内容 |
| --- | --- |
| 稳定性 | `live.ts` 登记已交还的编辑会话，代码着色、测量、装饰、表格工具条、链接提示和各种卡片的迟到回调先检查会话是否还在；编辑会话等所有视图放手后才释放。0.1.10 在 Windows 上出现过的意外退出没能复现，这一类可能的原因一并堵上。新增的界面压力测试把三份长文稿反复换主题、切视图、开合侧栏、新建和休眠，其间编辑图表、公式、脚注和代码 |
| 大纲 | 去掉竖线，当前章节垫一枚 `accent` 65% 的圆角底，标题粗体墨色，底块随章节滑动，减少动态效果时直接换位。没有标题的文稿，大纲栏只写一行淡淡的「暂无大纲」 |
| 文件树 | 默认只列 Markdown 文稿和六层以内装着 Markdown 的文件夹（一次列目录最多为此读取 4000 项，看不完的照常显示）。文件夹标题行的按钮和「显示非 Markdown 文件」偏好切换为全部文件，纯文本文件只在源码模式里打开 |
| 安全的 HTML | HTML 块读成 `htmlBlock` 原子节点，原文逐字保留。`html.ts` 容错解析、按允许清单清理（最多 4000 个元素），`htmlview.tsx` 用原生文字、图片和表格绘制，包括对齐、徽章行、表格、`<details>` 和链接；脚本、样式、内嵌页面、表单、`on*` 和 `style` 属性、`javascript:` 地址一律去掉。点按就地改源码并实时预览，导出时转成正文节点 |
| 字体 | 偏好设置新增正文、标题、代码三种字体的选择和自定义，`fonts.ts` 清理自定义清单并排除点阵宋体。编辑器、源码视图、界面文字和全部导出共用一套字体，和纸・印刷的标题默认跟随正文 |
| 纸墨长文 | 近白纸 `#FDFCF9`（PDF 纯白）、深墨 `#1E2229`、石色分隔线 `#E5E3DC`，墨蓝只用于细线和链接。PDF 和长图里脚注的返回箭头由画布用线条画出 |
| 代码块 | 语言标签缩成块内右下角的小标签，聚焦时加宽；开合侧栏后复制按钮和语言标签按新的正文宽度重新定位 |
| 文稿元数据 | YAML、TOML 元数据默认展开成着色的纸盒，可收起成一行 |
| 图标 | 新的应用图标：带笔尖的衬线 T 和一笔墨蓝，256 色 PNG，27,899 字节 |
| 测试 | 共 284 项无界面测试，比 0.1.10 多 10 项：新增 `html.test.ts` 6 项，界面测试新增 HTML 块和压力测试 2 项，`workspace.test.ts` 新增纯文本文件 1 项，`themes.test.ts` 新增字体 1 项。`disk.test.ts` 的文件夹列表、`templates.test.ts` 的纸墨长文和界面测试的元数据卡片随新行为改写 |

## 0.1.10 新增

| 方向 | 新增内容 |
| --- | --- |
| 和纸・印刷主题 | 内置第三套编辑器主题「和纸・印刷」：暖白纸色 `#FBF8F1`、墨色 `#1F2430`、墨蓝强调 `#2B4C7E`、沙色分隔线 `#E5DEC9`。标题改用宋体系衬线（`"Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", Georgia, serif`），一二级标题下有淡墨蓝细线，引用块左侧是墨蓝竖线加淡底，表头带暖色底。Pele 图表、公式 SVG、代码着色、表格、脚注和 TypeDown 自己绘制的菜单与卡片都按这套纸色重新取色，纸面文字、次要文字、强调色和按钮的对比度由测试按 WCAG 断言。主题由运行时的 `setTheme` 换上，`nsh.json` 里构建期的明暗主题不变 |
| 主题画廊 | 「偏好设置 → 外观」把原来的单个开关换成四张主题卡：暖纸浅色、炭墨深色、和纸・印刷、跟随系统，每张是该纸色的小样，点按即换，选中的卡片带可见焦点环和单选语义。跟随系统时可另选浅色一侧用「暖纸浅色」还是「和纸・印刷」，深色一侧仍是炭墨深色 |
| 导出模板 | 导出 PDF、长图 PNG 和可打印 HTML 之前弹出「导出模板」卡片，四种模板共用：**纸墨长文**（默认，米白纸、衬线标题、墨蓝 H1 细线和引用竖线、从第二页起的页眉与页脚 `1 / N`，深色编辑器下长图用夜间纸色）、**技术文档**（更紧的行距、药丸形语言标签、表格占满宽度、代码带细框）、**分享长图**（带纹理的暖色外框和卡片投影，卡片底部写标题和字数）、**极简打印**（纯 `#FFFFFF` 底、纯黑灰墨色、没有任何底色）。在卡片里点按一张即可切换，上一次的选择记在 `exportTemplate`。「偏好设置 → 导出」可以设默认模板，也可以关掉每次询问 |
| 测试 | 新增 `themes.test.ts`（三套调色板与 `nsh.json` 一致、各纸色里文字、强调色和按钮的 WCAG 对比度、各主题下图表、公式和代码的墨色、偏好存取）和 `templates.test.ts`（四种模板的版面、页眉页脚、色彩与 HTML 标记、内容安全策略、转义、快照隔离）。界面测试覆盖主题画廊的四张卡片和整窗底色，导出对话框的模板切换，原生画布测试对四种模板各生成一份 PDF 和 PNG |

## 0.1.9 新增

| 方向 | 新增内容 |
| --- | --- |
| 脚注 | 正文里的 `[^1]` 是一枚上浮的小标签，悬停浮出脚注内容，点按平滑滚到脚注并让它亮起片刻。`[^1]: …` 显示成一行小字：标签、能点开的链接、粗斜体和行内代码，右侧的 `↩` 回到引用处。点按脚注文字就地展开 Markdown 修改，缩进的续行一并保留。HTML、PDF 和长图都带上脚注 |
| 代码块 | 平时只在右上角留一枚淡淡的复制按钮，代码上方多出一行空白，按钮不会盖住代码。光标进入代码块时，块的右下角出现语言输入框，键入或从候选里挑选，一次改动即可撤销并立刻重新着色 |
| 图表与公式 | 点按图表、公式块或行内公式即显示源码和实时预览，键入约 150 毫秒后自动写回正文并标记未保存，不再需要「完成」按钮。点按别处、`Esc` 或 `⌘↩`（`Ctrl+Enter`）收起，从上下相邻的段落按方向键也能进出。平时没有边框 |
| 表格 | 去掉拖动列宽的把手。光标在表格里时上方浮出一条安静的工具条：加一行、加一列、左中右对齐、删除表格，右键单元格弹出同样的表格菜单 |
| 链接 | 悬停链接浮出地址，相对路径显示解析后的目标文件；关掉了「允许点击打开外部链接」时网络地址后多一句「已在设置中关闭」。关掉「允许点击打开外部链接」时，按住修饰键点按会复制地址并提示。`文稿.md#标题` 打开文稿后滚到那个标题，其他本地文件在系统文件管理器中显示 |
| 文稿元数据 | 开头的 YAML（`---`）或 TOML（`+++`）元数据折叠成一张卡片，标题行列出 title、date 和 tags；展开后直接编辑源码，点按别处自动写回。没改过时按原字节写回 |
| 测试 | 代码着色缓存的测试改为数扫描次数，不再按 120 毫秒的墙钟判断。界面测试的撤销步骤等菜单面板出现再点。切换文稿时右侧大纲的书签跟着当前文稿更新 |

## 正文

| 场景 | 可以完成的操作 | 当前边界 |
| --- | --- | --- |
| 所见即所得 | 输入标题、粗斜体、下划线、删除线、高亮、行内代码、链接、引用、分隔线和围栏代码。选区浮层可改格式，`==文字==` 输入即高亮，清除格式去掉选区的行内样式。围栏代码按语言着色，右上角可复制代码，光标在块内时右下角可改语言。光标在带样式的文字或链接里时，它的 Markdown 标记就地淡淡显出，可直接修改；一行里成对的 HTML 标签（如 `<kbd>`、`<abbr>`）读成样式，标签同样在光标处显出 | 上下标和文字颜色不在可保存的格式里；文件里成对的 `<sub>`、`<sup>` 只读成较小的字，不抬高也不压低（原生编辑器在自定义样式里做不到）。复杂嵌套或调整段落结构后，局部标记可能规范化。HTML 块按允许清单清理后画成原生内容，点按可编辑源码，没改过时逐字保存；文稿脚本不执行。代码着色是逐字扫描，不做语法分析，嵌套的模板和宏可能着色不准 |
| 斜杠命令 | 段落开头的 `/` 弹出块列表，按中文、英文或常用缩写筛选，例如 `/表格`、`/table`、`/h2`、`/公式`、`/pele`。回车删去 `/` 和筛选词并插入块，筛选词后面已有的文字留在新块里 | 只在段落开头触发，代码块和表格里不触发。输入法组字期间不弹出。图表和公式块插入的是示例源码，插入后点开卡片修改 |
| 列表和表格 | 有序、无序和任务列表及勾选。表格占满正文宽度，光标在表格里时上方的工具条和右键菜单可增删行列、删除整表、设置光标所在列的对齐，Tab 和 Enter 在单元格间移动 | GFM 使用一行表头。行数据超出表头列数时保留源码。单元格保持单行，其中的换行写成 `<br>`。列宽不能拖动 |
| 编辑与源码 | 复制为 Markdown，纯文本粘贴，`⌘/` 或 `Ctrl+/` 在正文和源码间切换。支持中文组合输入和原生撤销 | 未改源码时复用富文本会话。改过源码再返回正文会重新解析，撤销记录按各自会话保存。Windows 运行器去掉了宿主的语法着色模块，源码视图的标记着色由 TypeDown 自己计算，超过 256 KiB 的文件保持纯文本。两种视图的字数同一口径，都从正文数 |
| 段落命令 | 在顶层段落中上移、下移或复制，列表、引用和表格不会被拆开，每次结构改动可一次撤销 | 表格单元格中的段落命令不执行。跨块复杂选区仍由原生 RichEditor 决定 |
| 公式和元数据 | 行内公式与 `$$` 公式块排版成 SVG，点一下显示源码，键入即写回，点按别处或 `Esc` 收起，输入 `$…$` 或在空行输入 `$$` 后回车即可创建。支持上下标、分式、根式、大型运算符、定界符、重音、常用字体命令和矩阵、`cases`、`aligned` 等环境。插入 YAML 文稿头，文件开头 `---` 或 `+++` 包住的 YAML、TOML 元数据是一块安静的等宽文字（键名带色），点按即可就地编辑 | 只实现常用的 TeX 数学子集，不支持宏定义、`\href`、图片和颜色以外的扩展包命令，写不出来的公式显示原文和原因。单个公式源码 8 KiB。货币和数学分隔符按上下文区分 |
| 脚注和目录 | 插入脚注时自动分配未用的编号并跳到定义，在定义里再执行一次返回引用。引用是上浮的小标签，悬停预览、点按跳到脚注；点按脚注定义就地修改；脚注里的链接可点，`↩` 回到引用。可插入独占一段的 `[TOC]` 标记 | `[TOC]` 只作为标记保留，不展开成目录。脚注只认段首的 `[^标签]: `，引用和列表里的也一样；写在列表项第一段的保持原文。脚注文字里的图片显示成说明文字。正文中多次引用同一脚注时，返回首个匹配处 |
| Mermaid 与 Pele | pele 支持的 22 类图都能显示，`mermaid` 和 `pele` 两种围栏都画成图表卡片，跟随明暗主题，点按卡片编辑源码并实时预览，键入即写回正文。pele 在第一次需要画图时才载入 | 交互指令、链接、图片和自定义样式表不生效，颜色固定为纸色调色板。每篇文稿前 32 个图表围栏绘制成图，其余保留为代码块。源码超过 32 KiB 或画面超过 4096 × 4096 时保留源码。pele 载入失败时卡片写「图表引擎无法载入」，源码照常可编辑 |
| 图片 | 本地和 `http`、`https` 图片在正文里显示，支持 PNG/APNG、JPEG/JFIF、GIF、WebP、BMP/DIB、本地 SVG/SVGZ、TIFF、ICO、AVIF 与 HEIC/HEIF，按原图宽度、最宽与正文相同，读到尺寸后才挂载。点按独立图片在正上方流内展开单行 Markdown 编辑条，与文字混排的行内图片按行高基线对齐并提供悬停预览与浮动编辑浮层 | 网络图片只用 `GET` 读取，不存进 `assets/`，离线、缺少系统解码器或读不到时显示清晰的五语回退标签。关掉「偏好设置 → 图片 → 网络图片」后不再请求。导出、搜索和 AI 上下文不读取网络图片 |
| 链接 | 悬停显示地址或解析后的目标文件。按住 `⌘` 或 `Ctrl` 点按：`http`、`https`、`mailto` 交给系统浏览器，`#标题` 平滑滚到本文的标题，相对文稿所在文件夹的 `.md` 在 TypeDown 里打开并滚到 `#标题`，其他存在的本地文件在系统文件管理器中显示。`⌘K` 或 `Ctrl+K` 的卡片可修改、复制或在浏览器中打开 | 其他协议、找不到的标题和不存在的文件只在卡片里显示地址。关掉外部链接时点按只复制地址。按住修饰键点按的手势只在 Windows 打包应用里实测过；跟随链接的判断和链接卡片有无界面测试，手势本身没有，因为测试宿主无法带修饰键点按 RichEditor |
| 阅读、专注和排版 | `F7` 阅读、`F8` 专注、`F9` 打字机、选区和全文的字数、估算阅读时长、手动添加中西文间距，偏好设置里调字号、正文宽度和行高 | 打字机居中限正文，阅读时歇着 |

## 查找、文件、设置和恢复

| 场景 | 可以完成的操作 | 当前边界 |
| --- | --- | --- |
| 桌面操作 | 多篇文稿（点文稿名、`Ctrl+Tab` 或文件侧栏的「已打开文稿」切换）、重开关闭的文稿、最近文件、快速打开、在文件树里移动、命令面板，确认和菜单都在 TypeDown 自己的卡片里。两条侧栏各自开合，左上角是菜单和文件侧栏的开关，右上角是设置按钮和大纲的开关，左下角的玻璃胶囊放着阅读、源码、专注、打字机四枚模式开关，字数是右下角的一行小字，查找用 `Ctrl+F` 或菜单打开，支持字号缩放、可调分栏（`role="splitter"`）、整窗平滑滚轮、五种界面语言、明暗与和纸主题、减少动态效果 | 关闭窗口直接退出（有未保存编辑时先确认）；关闭后重开读取磁盘版本。拖入和系统文件关联只接收 Markdown 文件。移动文件不会改写别的文稿里指向它的链接。选文件、文件夹和保存位置用系统的对话框 |
| 偏好设置与快捷键 | 窗口内的偏好设置页，通用、外观、图片、导出、快捷键、更新、关于七个分类。「通用」里有界面语言、自动保存、回车键、本地版本、便携 JSON 配置备份与按日轮转运行日志；「图片」里有本地保存、远程图片开关与可选图床上传（`关闭 / Pail / 自定义 API`）；「导出」里配置五套内置版式参数、检测本机 `pandoc` 与 `weavon` 并管理自定义外部导出条目；「更新」里有自动检查更新（默认关）、检查频率、更新来源与「检查更新」。所有命令（含默认未绑定命令）的快捷键都能直接浏览、搜索、录制、清除和恢复默认，冲突时先确认再从另一条命令上拿走组合 | 录制的组合需包含 `⌘`、`⌃`、`⌥`（Windows 和 Linux 上是 `Ctrl` 或 `Alt`），或是 F1 至 F12。录制一次只设一个组合，有多个默认组合的命令恢复默认后找回全部。系统保留的组合（如 `⌘Q`、`Alt+F4`）和系统编辑操作的组合不能占用。设置里无法识别的按键在载入时丢弃 |
| 当前文稿 | 大纲导航、整词、大小写、正则、选区内查找和替换。全部替换可一次撤销 | 替换文本中的 `$1` 等按字面插入。命中超过 10000 条时限制批量替换。其他编辑导致选区失效时关闭受限查找 |
| 当前文件夹 | 逐层展开目录树，默认只列 Markdown 文稿和装着 Markdown 的文件夹，用文件夹标题行的按钮改为列出全部文件，纯文本文件只在源码模式里打开；过滤隐藏项、Windows 配置目录和构建目录，可在文件夹标题行的菜单里显示隐藏与构建目录。上次打开着的文件夹在启动时连同文件树一起回来，可随时退出文件夹。文件树可就地新建文稿和文件夹、重命名、移到回收站、复制路径、复制为 AI 上下文和在系统文件管理器中显示。在文件夹中查找按文稿分组列出带行号的命中行，未保存的编辑按当前内容搜索，选中结果后打开文稿、定位并短暂亮起 | 重命名拒绝覆盖已有的同名项，正在打开的根目录不能重命名或移走。移到回收站依赖系统回收站，删除后在系统里恢复。快速打开查整个文件夹的文稿名和内容。跨文件搜索按字面匹配，忽略大小写，不支持正则，跳过隐藏项、构建目录和符号链接，达到上限时提示结果不完整 |
| 文稿和图片 | 保留 UTF-8 BOM、换行和未修改块。支持保存、另存、选择或拖入、粘贴本地 PNG/APNG、JPEG/JFIF、GIF、WebP、BMP/DIB、SVG/SVGZ、TIFF、ICO、AVIF 与 HEIC/HEIF，并按内容去重，粘贴截图不必先保存。点按文稿名就地改名 | 单个文本文稿的读写上限为 8 MiB，本地与剪贴板图片单张读写上限为 48 MiB，内置导出写入上限为 64 MiB。导入图片：文稿在所开文件夹里时按「文件夹内图片」放进 `assets/`、同名 `.assets/` 或保持原路径；草稿、单独打开的和文件夹以外的文稿，粘贴的截图存进 TypeDown 的 `temp-images/`（不自动清理），已有图片文件保留原路径。另存为不搬运附件，网络图片不下载到本地 |
| 恢复和版本 | 可选自动保存、本地草稿、退出补写、重启恢复、冲突检测、重载确认、历史副本。重启后每篇文稿回到上次的光标和阅读位置，略过已删除且没有草稿的文件，原文件不在的草稿恢复为未命名草稿，起过名的草稿带着名字回来。可比较历史或磁盘与当前稿，用原生差异视图查看行内改动 | 没有未保存编辑的文稿跟随它的文件，光标和阅读位置不动，原来的内容留在本地版本里；有编辑的由提示条说明，尚无自动三方合并。休眠的文稿撤销记录清空 |

## 导出和打印

| 目标 | 输出内容 | 当前边界 |
| --- | --- | --- |
| PDF | A4 页面，标题、正文、引用、列表与任务框、表格、着色代码、图表、公式和页码 `1 / N`，中文按字断行。可选嵌入本地 PNG、JPEG、GIF 和 WebP | 每页是一张两倍分辨率的页面图（`DeviceRGB`，没有透明通道），上面有一层看不见的文字，可以选中、复制和查找；网页链接、指向标题的链接、目录和脚注可以点按，指向其他文件的链接不行。图表里的字、页眉和页码不能选中。最多 60 页。脚注引用写成 `[标签]`，脚注写成以标签开头的一段 |
| 长图 PNG | 两倍分辨率的一整张图，纸墨长文和分享长图 780 点宽，技术文档 860 点宽，极简打印 780 点宽。纸墨长文跟随编辑器的明暗，深色主题下是夜间纸色；其他模板始终是浅色纸 | 最高 16384 像素，超出时在截断处注明 |
| 可打印 HTML5 | A4、18 毫米页边距、`@media print`、表格、着色代码、下划线和高亮，行内的成对 HTML 标签只有清单内的写成同名元素（除 `title` 外无属性），其余写成转义文字。图表和公式是内嵌 SVG，选择嵌入时本地图片写成 `data:` 图片 | 离线静态页面，内容安全策略禁止脚本、外部资源和表单。脚注引用是上标链接，脚注带回到引用的 `↩`，元数据写成代码块。`[TOC]` 按原文保留。用系统浏览器打开后打印，分页受打印设置影响 |
| 纯文本 | 保留正文、表格行、图片说明、代码、公式和图表源码，去掉成对的行内 HTML 标签 | 不包含图片和版式 |
| 外部工具（`pandoc` / `weavon`） | 「偏好设置 → 导出」配置常用预设或自定义名称、扩展名和参数模板（`{input}`、`{output}`、`{title}`、`{dir}`），添加后出现在 `≡ → 文件` 菜单和命令面板，经独立临时快照输出 DOCX、EPUB、矢量 PDF 等格式 | 仅允许调用 `nsh.json` 白名单内的本机 `pandoc` 与 `weavon`（含 macOS Homebrew 常见路径），不经 shell，需用户在系统 `PATH`（或 macOS 预列路径）中自行安装 |
| AI 上下文 | 剪贴板里的一份 `# Context Bundle`，每份文件带 `## File:` 标题和 Markdown 围栏，提示文件数与估算 token | 文件夹最多 32 份文稿、合计 512 KiB、256 个目录，跳过隐藏项、符号链接和依赖目录。token 按每 3.5 个字符估算，并非精确计数 |

三种导出共用四套模板（纸墨长文、技术文档、分享长图、极简打印），导出前在卡片里选择，选过的模板记为下次的起点。模板只决定版面、字体和墨色，正文、选区和撤销栈不受影响；纯文本和 AI 上下文不分模板。

导出遇到外部改动时会重新校验目标，原稿不会被导出内容替换。画不出来或超出预算的图表保留代码，未能嵌入的图片和被截断的页数都在完成提示里说明。本地图片每次导出都询问是否嵌入。网络图片从不为导出读取，写成它的说明文字。

## 0.1.17 指标

- Windows 发布产物的 `TypeDown.exe` 为 19,922,432 字节，比 0.1.16 多 331,776 字节，多出来的是 NSH 的更新模块：zip、tar、semver 和更新逻辑。`TypeDown.zip` 为 9,789,865 字节（也是更新归档 `TypeDown-0.1.17-windows-x86_64.zip`），`bundle.nshc` 为 1,519,750 字节。`App.tsx + src/` 共 30 个文件（`App.tsx` 加 `src/` 下的 29 个模块，新增 `updates.ts` 和 `log.ts`）、8,131 行和 644,931 字节。
- `check` 通过 358 项无界面测试，比 0.1.16 多 13 项：更新 9 项、日志 3 项、文件树 1 项。`native`：52 项里第一遍 51 项通过，失败的「图表卡片编辑」单独重跑两次都通过，整套再跑一遍 52 项全部通过。`test bench --release` 每次通过 4 项基准。三次基准的中位数：解析 147 毫秒、重建索引 18 毫秒、查找 40 毫秒、跳转 2.1 毫秒、文件夹搜索 259 毫秒；普通输入 P50 0.174、P95 0.421 毫秒，代码块里输入 P50 0.272、P95 0.586 毫秒；行内语法展开时光标进出 P50 0.25、P95 0.77 毫秒，段内打字 P50 0.09、P95 0.17 毫秒。
- 更新在 Windows 11 上实测：用隔离的副本（改了应用 id，应用数据放在临时的 `APPDATA`），对着 127.0.0.1 上用一把临时密钥签名的更新源，看过检查、中文的更新说明、带进度的下载、安装并重启（旧进程退出，新进程从同一个文件夹启动，磁盘上的文件是新版本）；退出时安装（更新先放在应用旁边，窗口关闭时换入；重新打开后一句未保存的话回来了，磁盘上的文件没动）；更新后的应用再检查时报告已是最新。真实的 GitHub 更新源和密钥，以及 macOS 和 Linux 上的替换，没有验证。

## 0.1.16 指标

- 新增一项基准（发布模式）：3,000 段带样式的段落（291,778 个 UTF-16 单位）里，光标进出一段 P50 0.25 毫秒、P95 0.66 毫秒，在展开的段里输入 P50 0.08 毫秒、P95 0.10 毫秒（三次的中位数）。
- 图片内存：Windows 隔离副本里，二十张 2400 × 1500 PNG 的文稿滚到末尾，私有工作集 0.1.15 为 384 MB，0.1.16 为 321 MB（刚打开时 180 MB 对 168 MB）。
- PDF 的对象数为 `4 + 3 × 页数`（原为 `6 + 3 × 页数`）。
- Windows 发布产物的 `TypeDown.exe` 为 19,590,656 字节，比 0.1.15 多 1,481,216 字节；本版新用到的宿主模块只有 `pdf.ts` 里解开和重新压缩页面图的 `zlib`。`TypeDown.zip` 为 9,619,762 字节，`bundle.nshc` 为 1,508,550 字节。`App.tsx + src/` 除 `vendor/` 外共 28 个文件、7,933 行和 626,559 字节，所有源文件行长均不超过 120 个字符。
- `check` 和 `test tests --release` 均通过 345 项测试，比 0.1.15 多 34 项：行内语法展开 28 项、源码着色 3 项、界面 2 项、Markdown 往返 1 项。`native` 通过 52 项原生 UI 测试，`test bench --release` 连跑三次，每次通过 4 项基准。
- 三次发布模式基准的中位数为：解析 143.53 毫秒，索引 21.39 毫秒，查找 34.39 毫秒，跳转 2.17 毫秒，250 处替换 60.34 毫秒，输入 P50 0.178 毫秒，P95 0.457 毫秒，快照 14.57 毫秒，重建索引 20.76 毫秒，源码索引 19.89 毫秒；24,000 处中西文接缝加空格 369.24 毫秒，400 份文稿的文件夹搜索 252.05 毫秒，未命中 297.42 毫秒，收集上下文 66.26 毫秒；代码样本整篇着色 172.82 毫秒，按视口着色 2.51 毫秒，命中缓存 0.49 毫秒，交给原生编辑器 3.27 毫秒，代码块里输入 P50 0.272 毫秒，P95 0.692 毫秒。
- 三次之间的起伏：解析为 156.07、141.92 和 143.53 毫秒，查找为 34.16、34.39 和 43.16 毫秒，未命中搜索为 297.42、334.82 和 285.91 毫秒，普通输入的 P95 为 0.457、0.336 和 0.480 毫秒，代码块里输入的 P95 为 0.645、0.692 和 0.750 毫秒，行内语法展开里光标进出的 P95 为 0.660、0.424 和 0.682 毫秒，输入的 P95 为 0.094、0.099 和 0.230 毫秒。


## 0.1.15 指标

- Windows 发布产物的 `TypeDown.exe` 为 18,109,440 字节，与 0.1.14 相同，运行器的特性没有变，仍然保留 `js`、`editor`、`rich-editor`、`svg`、`net` 和 `webp`，去掉 `highlight` 与 `math`。`TypeDown.zip` 为 8,994,331 字节，`bundle.nshc` 为 1,493,438 字节。`App.tsx + src/` 除 `vendor/` 外共 26 个文件、7,573 行和 601,594 字节。所有源文件行长均不超过 120 个字符。界面使用的 62 个本地 Lucide SVG 均已导入并在界面中渲染，`resources/kubai/` 已删除。
- `check` 和 `test tests --release` 均通过 311 项测试，数量与 0.1.14 相同，没有新增：工具坞、图标、动效和版本号的测试按新的行为改写。`native` 通过 50 项原生 UI 测试，`test bench --release` 连跑三次，每次通过 3 项基准。
- 三次发布模式基准的中位数为：解析 152.20 毫秒，索引 24.57 毫秒，查找 35.14 毫秒，跳转 2.20 毫秒，250 处替换 60.37 毫秒，输入 P50 0.177 毫秒，P95 0.416 毫秒，快照 12.63 毫秒，重建索引 23.05 毫秒，源码索引 18.39 毫秒；24,000 处中西文接缝补空格 376.94 毫秒，再次执行 179.40 毫秒，带空格快照 286.31 毫秒，撤销 28.86 毫秒，解析带格式文本 357.60 毫秒，写入带格式文本 292.81 毫秒，400 份文稿搜索 270.16 毫秒，未命中搜索 338.29 毫秒，从 400 份文稿的文件夹收集 AI 上下文 68.66 毫秒，整理 32 份文稿的上下文包 2.08 毫秒。
- 代码样本中，不设记号上限时整篇着色 161.05 毫秒，按视口给 600 个记号着色 2.31 毫秒，命中缓存时 0.48 毫秒，交给原生编辑器 2.50 毫秒，在已着色的代码块里输入 P50 0.279 毫秒、P95 0.612 毫秒，输入后重新着色 1.18 毫秒。
- 三次之间的起伏：解析为 150.37、156.04 和 152.20 毫秒，查找为 41.08、34.96 和 35.14 毫秒，未命中搜索为 354.87、332.68 和 338.29 毫秒，普通输入的 P95 为 0.194、0.416 和 0.527 毫秒，代码块里输入的 P95 为 0.612、0.719 和 0.429 毫秒。本版只改图标、工具坞、滚动条、源码视图的装饰和大纲跳转的取消，没有碰解析、索引、查找、着色和输入的路径；解析的中位数 152.20 毫秒比 0.1.14 的 142.95 毫秒高，没有进一步排查，各次测量之间的差别与机器负载有关。代码块里输入的 P95 中位数 0.612 毫秒比 0.1.14 的 0.553 毫秒高，仍列入待办在空闲的机器上复查。
- 打包检查确认 `capabilities.json` 的网络授权只有对 `http`、`https` 地址的 `GET`（`hosts` 为空），`openUrl` 只放行 `http`、`https` 和 `mailto`，`process.execute` 为空。Windows 包另外检查 `TypeDown.exe` 不含 syntect，带有读网络图片的 HTTP 客户端和 WebP 解码器，支持每显示器 DPI，版本号为 0.1.15。本版没有新增任何联网或授权。
- 打包应用在 Windows 11 上实测：用 Cua Driver 驱动 `dist\windows\TypeDown` 的一份副本，副本里把应用 id 改成另一个，应用数据放在临时的 `APPDATA` 目录里，示例文稿放在临时文件夹里，结束后两处都已删除。打包应用是单实例的，所以只按进程号结束测试实例。实测前后真实的 `%APPDATA%\com.packr2.typedown` 的校验和相同。实测逐项看过：工具坞是四枚 Lucide 图标，没有间隙也没有底块，文件侧栏和大纲开着时是墨色、源码关着时是淡墨色，切到源码视图后源码是墨色；查找不在工具坞里；滚轮滚动页面时，页面的滚动条以一条 8 像素宽（200% 缩放下 4 点）的细线出现在正文画布的右缘，两秒后消失；源码视图里没有光标所在行的底带和缩进参考线。没有验证的：滚轮取消大纲跳转（只有已有的 `cancelReach` 单元测试和一条对源码的断言覆盖）、深色和和纸・印刷主题下的新图标、macOS 和 Linux。
- Rich 和 Source 视图共享一个光学居中的画布，宽度默认跟随窗口。命令面板使用原生 `<Command>`，冲突和历史比较使用原生 `<DiffView>`。确认、导出模板卡片、菜单、斜杠命令列表、链接卡片、表格工具条和链接提示由 TypeDown 绘制，代码中没有 `AlertDialog` 和 `Menu.popup`。

## 大文稿限制

- 单个文本文稿读取和写入都不超过 8 MiB；内置导出写入上限为 64 MiB；本地与剪贴板图片写入上限为 48 MiB。
- 单张表格超过 6,000 格、单个列表超过 15,000 项、整篇约 40 万个条目（约 40,000 个段落），或单个段落、代码块过长（每行 72 个字符时约 25,000 行，Linux 上约 4,500 行）的文稿用源码视图打开；超过 20,000 格、30,000 项、150 万个条目或上述长度的两倍，就不再切到正文。
- 文件树每一层最多显示 1000 项，并从至多 4096 个候选项里选取。跨文件搜索限制为 12 层、128 个目录、512 份文稿，单份 2 MiB，合计 32 MiB。查询上限为 256 个 UTF-16 单位，最多显示 200 个命中。已开始的单次文件读取结束后才能取消。
- 文稿内查找的查询上限为 1024 个 UTF-16 单位，最多收集 10000 条结果，同时高亮 500 处。
- 差异比较两侧合计超过 4194304 个 UTF-16 单位时不显示逐行差异，可另开副本查看完整内容。
- 单张图表源码不超过 32 KiB，画面不超过 4096 × 4096，每篇文稿最多绘制 32 张图。公式源码不超过 8 KiB。画好的图表最多缓存 12 张、合计 8 MiB，排好的公式最多缓存 96 个、合计 2 MiB。
- 正文里的图片最宽与正文相同。
- 一个 HTML 块最多解析 4000 个元素，其余省略。文件树判断文件夹里有没有 Markdown 时最多往下看 6 层，一次列目录合计最多读取 4000 项，没看完的文件夹照常显示。
- 不在眼前的文稿按最近使用的顺序保留编辑会话，一共约 48 MB（约 22 篇 9 KB 的笔记），其余的干净文稿休眠；有未保存编辑、冲突、正在保存或组字的文稿不受此限。共享的 Markdown 编解码会话闲置 10 秒后释放。
- 代码着色跳过超过 64 KiB 的块，一次最多扫描 256 KiB 代码，同时最多 600 个着色记号，记号缓存最近 256 个块。
- PDF 最多 60 页，长图最高 16384 像素。导出时嵌入的本地图片最多 32 张，单张 16 MiB，合计 64 MiB。
- 一次最多选择 16 张图片导入，单张 48 MiB。同名而内容不同的图片最多编号到 99。

## 已完成的里程碑

| 版本 | 内容 |
| --- | --- |
| 0.1.0 | 首个版本：原生跨平台 Markdown 编辑器，Rich 与 Source 两种视图，本地保存与恢复 |
| 0.1.1 | 搜索选项开关、文件夹体验和排版打磨 |
| 0.1.2 | 编辑器排版、随主题的图表和写作命令 |
| 0.1.3 | 更顺的写作流程、窄窗下的对比视图 |
| 0.1.4 | 精简代码、文件树定位无警告、CI 改用 Node 24 |
| 0.1.5 | 统一的纸面界面：顶栏精简，正文居中，各面板共用一套纸色与间距 |
| 0.1.6 | Mermaid 与 Pele 图表、TeX 公式、代码着色，以及 PDF、长图和 HTML 导出 |
| 0.1.7 | 安静的顶栏、斜杠命令和窗口内的偏好设置 |
| 0.1.8 | 网络图片与 WebP、链接打开与跳转、左右两条侧栏 |
| 0.1.9 | 脚注、图表和公式随写随存、代码块语言、表格工具条、链接提示、文稿元数据卡片 |
| 0.1.10 | 「和纸・印刷」主题与主题画廊，四套导出模板和导出模板卡片 |
| 0.1.11 | 编辑会话的交还与压力测试，安全的原生 HTML，字体选择，新大纲和只列 Markdown 的文件树，展开的元数据，纸墨长文新纸色，新图标 |
| 0.1.12 | 通高的文件侧栏，只剩菜单和文稿名的顶栏，左下角的工具坞，四个分类的偏好设置，更少的默认快捷键，克制的动效 |
| 0.1.13 | 图片不再抖动，没有文件夹的侧栏，去掉图表和卡片上的说明文字，两列对齐的查找与替换，整块 HTML，图片存放设置与临时目录 |
| 0.1.14 | Windows 10 和 Linux 上统一的无边框圆角窗口（自绘三枚窗口按钮、缩放区和拖动区），工具坞与字数胶囊的底线对齐，右栏细线，安静的空大纲 |
| 0.1.15 | Lucide 图标，去掉装饰性动效，四枚图标的工具坞（查找改走快捷键和菜单，开关不再垫底色），整个应用统一的滚动条，源码视图去掉底带和缩进参考线，滚轮取消大纲跳转 |
| 0.1.16 | 左上角的 `≡`、左下角四个工具的玻璃胶囊、右下角字数的胶囊，滑动的选中底色，行内语法在光标处展开，源码视图的标记着色，脚注定义和元数据就地编辑，更干净的命令面板、偏好设置和文件夹浏览器，去掉看大图而在图片下方的卡片里改写它的 Markdown，行内成对的 HTML 标签读成样式，PDF 页面写成 `DeviceRGB`，图片读到尺寸再挂载 |
| 0.1.17 | 可选的带签名自更新（「关于」里的「检查更新」，安装并重启、退出时安装、跳过此版本，默认只在你点按时联网，「启动时检查更新」默认关闭），八个文件的发布产物和 `latest.json` 签名，展开子文件夹不再先空一下，退出文件夹同时关闭其中的文稿，文件夹开关换成 `list-filter` 图标，可选的运行日志 |
| 0.1.18 | 官网镜像与 GitHub 两个更新来源，可选的检查频率，增量更新，再次展开文件夹时第一行立刻出现，官网 |
| 0.1.19 | 可点击的 `[TOC]`，后退与前进，可拖宽并按级折叠的大纲，拖动滚动条不再被拉回，两种视图同一口径的字数，Linux 输入法先收到按键，Linux AppImage |
| 0.1.20 | 光标在标题里时页边显示级别，自定义字体不再被预设覆盖，AppImage 的更新信息与 `.zsync` |
| 0.1.21 | 修复 Windows 和 macOS 上快速开合文件夹时的闪退，打开单个文件，更稳的选区工具，和页面同一层的侧栏，磨砂玻璃胶囊，不着色的 front matter，Linux deb 包和 Dock 图标 |
| 0.1.22 | 打开就写不再替换开头的 front matter，撤销不再被打开的卡片写回，页面跟着光标到文末，和正文同一字体的源码视图，一次找名字和内容的快速打开，重启后仍展开的文件夹，嵌套的脚注，英特尔 Mac 的包，NSH 0.11.0 |
| 0.1.23 | 回车可以改成换行，Linux 上用户自己的 GTK 主题不再盖住光标和编辑框 |
| 0.1.24 | 在文件树里拖动，系统的打开对话框，右上角的大纲开关，关闭窗口后留在托盘 |
| 0.1.25 | 内容特别多的文稿用源码视图打开，打不开的文件说得清楚，重启后全部文稿回来，没有显卡的 Linux 少用内存 |
| 0.1.26 | 文稿跟随被别的程序改动的文件，切回小文稿不必等，长文稿打开更快，AppImage 自带 GTK 4 |
| 0.1.27 | 阅读模式，跟随窗口的正文宽度，左下角一排图标，同步滑动的两栏，表示文稿状态的圆点，重启后回到原处，显示多余的空行，PDF 里的文字和链接 |
| 0.2.0 | 界面从一个样子连续地变成另一个样子：查找、文件夹、菜单、切换文稿、各种卡片和列表 |
| 0.2.1 | 外部导出工具（Pandoc / Weavon）与独立「导出」设置页，关闭最后一篇文稿不再自动新建无标题草稿，拖放或命令行传入文件夹打开，CI 缓存按 Rust 版本区分 |
| 0.2.2 | 标题行首 `# ` 就地展开与图片流内编辑条，克制状态圆点与干净文稿自动清理，代码悬停复制与紧凑留白，统一合成层菜单动效与模式胶囊，偏好设置六分类与独立「更新」页，性能与运行器瘦身，macOS 模态菜单拦截 |
| 0.2.3 | 滚动与图片/卡片编辑的大纲跟踪修复，源码模式暂停打字机，跨版本更新日志渲染与外观字体预设说明，Nix Linux 构建修复 |
| 0.2.4 | 便携 JSON 配置导出导入，显示非 Markdown 文件与防卡顿重扫，异步不阻塞可取消 PDF 导出与 216 DPI/导出参数设置，就近锚定链接卡片、浮动条边界与格式/弹层互斥，文档一致性检查与离线截图 |
| 0.2.5 | 源自 Kami 排版的五套内置导出模板（含 3:4 社媒卡片与专刊封面），统一「导出其他格式…」面板与外部导出 WebP 本机转码/容器校验，界面与正文字体分离，Windows 10 原生 DWM 阴影，表格安全两步删除，更新页布局优化 |
| 0.2.6 | 升级至 NSH 0.11.1 并清理五处上游绕行，右下角双槽通知卡片与 2.5px 精细进度条，齐线数字衬线导出与本机中文衬线自动回退，「和纸・印刷」色系统一，精简更新进度条与「关于」页 |
| 0.2.7 | 石灰色引用细线与方向感知合成动效，代码块悬停复制与右下角语言标签，图表与编辑卡片对比度提升，独立模板短代码保留，视觉化导出设置重构与三联开源「关于」页，滚动条滑入淡出与平滑滚轮 |
| 0.2.8 | 纯粹 4 模式胶囊、右上角设置按钮与 5 组菜单，严格内部行内语法展开与平滑打字机居中，行内嵌字图片，五类 GFM 告警块、双层水彩荧光高亮与块级对齐，按需懒加载与内存治理，零注册表 Windows 便携包与安装程序可选项 |
| 0.2.9 | 可选本机 CLI 图床上传，打字时大纲零闪烁，上下文感知纯文本粘贴与短代码 URL 保护，源码粗体标题光标对齐，大目录折叠动效与超长文件名中间省略，更新重启前置确认、偏好设置过渡与连续进度条 |
| 0.2.10 | 独立「偏好设置 → 图片」分页与移除多余外链开关，多图床独立配置、自定义 HTTP API 图床上传与六套预设，单行独立块级公式（`$$...$$`），有界缓存 `<Canvas>` 公式与 HiDPI Mermaid 预览，macOS 查找键清空修复 |
| 0.2.11 | 五语本地化与分系统/语言原生矢量字体预设，原生 BMP/SVG/TIFF 图片、48 MiB 粘贴上限与源码模式贴图，自定义 API 系统凭据库/AES-256-GCM 加密保险库与三段上传菜单，大目录侧栏性能与同名路径消歧，连续形变浮动条与 `HtmlCard` 弹簧抽屉，本地版本↔比较连续过渡，紧凑 PDF/PNG、按日轮转日志与移除系统托盘 |
| 0.2.12 | 扩展 `.jfif`/`.dib`/`.svgz`/`.apng`/`.ico`/`.avif`/`.heic`/`.heif` 等图片格式与五语缺失解码器回退，侧栏悬停/聚焦渐变色匹配，`#shell-stage` 遮挡挂起，快捷键直接列出未绑定命令，中性灰 PDF/PNG 原地折叠为 `/DeviceGray`，构建与 CI Node.js 26.15.1 LTS 升级 |
| 0.2.13 | 升级至 NSH 0.12.0 与 TypeScript 7.1.2 并移除四处已解决上游绕行，整窗平滑滚轮与分栏无障碍 `role="splitter"`，导出 64 MiB 与图片 48 MiB 写入上限提升，Windows Inno Setup 增量更新修复与安全卸载清理，代码语言选择器定位修复与快捷键重筛优化，冗余旧代码清理 |

## 接下来的版本

要做的事都在 GitHub 的 issue 里，由[里程碑](https://github.com/DejavuMoe/TypeDown/milestones)排期：一个版本一个里程碑，还没有定下版本的放在 `Backlog`，开工前再决定放进哪一版。绕开的 NSH 问题带 [`upstream`](https://github.com/DejavuMoe/TypeDown/labels/upstream) 标签，各记一条。这份文件只记方向和已经完成的内容，不再列待办。

每版的版本号平时只递增末位，`nsh.json` 的 `version` 与 `build` 一起改。发布顺序固定：先只推 `master`，等[三端 CI](../.github/workflows/ci.yml) 在 macOS、Windows 和 Linux 上全部通过，再创建并推送带注释的标签，由[标签发布工作流](../.github/workflows/release.yml)发布；标签之前先写好 `release/<版本>` 的五种语言（`.md`、`.zh.md`、`.zh-Hant.md`、`.ja.md`、`.ko.md`）。发布成功后同一工作流更新官网，再关闭这一版的 issue 和里程碑。

每版开工前核对一次 NSH，有新的正式版就按 `AGENTS.md` 同步六个平台架构的摘要与接口测试。`0.1.22` 升级至 NSH `0.11.0`，移除了 Linux 输入法、Alt 快捷键与嵌套提示三处绕行；`0.2.6` 升级至 NSH `0.11.1`，移除了 Linux 透明圆角外底色（[#26](https://github.com/DejavuMoe/TypeDown/issues/26)）、用户 `gtk.css` 主题覆盖（[#45](https://github.com/DejavuMoe/TypeDown/issues/45)）、`Ctrl+End` `followCaret`（[#40](https://github.com/DejavuMoe/TypeDown/issues/40)）、列表未闭合注释崩溃（[#67](https://github.com/DejavuMoe/TypeDown/issues/67)）与分隔线后空标题重试（[#68](https://github.com/DejavuMoe/TypeDown/issues/68)）五处绕行；`0.2.13` 升级至 NSH `0.12.0`（含 TypeScript `7.1.2`），带来了原生中文强调与标点前裸链接、大量短段落排版提速（[#61](https://github.com/DejavuMoe/TypeDown/issues/61)）、64 MiB 导出与 48 MiB 图片写入上限（[#169](https://github.com/DejavuMoe/TypeDown/issues/169)、[#180](https://github.com/DejavuMoe/TypeDown/issues/180)）、Windows Inno Setup 增量更新修复（[#170](https://github.com/DejavuMoe/TypeDown/issues/170)）和插件钩子安全修复（[#48](https://github.com/DejavuMoe/TypeDown/issues/48)），并移除了 Linux glibc `absent`（[#47](https://github.com/DejavuMoe/TypeDown/issues/47)）、`nsh run` 开发启动项清理（[#46](https://github.com/DejavuMoe/TypeDown/issues/46)）、macOS `onLayout` 焦点延迟（[#29](https://github.com/DejavuMoe/TypeDown/issues/29)）与 Windows 开发参数过滤（[#82](https://github.com/DejavuMoe/TypeDown/issues/82)）四处绕行；Linux `.deb` 的上游 WebKitGTK 与 GTK 4.14 / glibc 依赖也已由 NSH `0.12.0` 解决（[#27](https://github.com/DejavuMoe/TypeDown/issues/27)），TypeDown 因 xz 压缩（25 MiB 镜像限额）、单遍复用 AppDir、`Section: editors` 与 `copyright` 继续保留自建 `debian()`。

### 方向

- **阅读**　读得多、写得少的人也要用得顺手，写作的东西不去打扰他们。
- **界面**　状态用颜色说，不另加控件。不做横向的标签，也不做界面文字和图标的放大。
- **写作本身**　不能无损解析的语法继续收窄。
- **真实的机器**　macOS 和 Linux 的包来自 CI，还没有在实机上看过的列在 [#18](https://github.com/DejavuMoe/TypeDown/issues/18)。
- **性能**　先测量再改，待复查的数字在 [#17](https://github.com/DejavuMoe/TypeDown/issues/17)。
- **等上游的**　系统打印（[#50](https://github.com/DejavuMoe/TypeDown/issues/50)）取决于 NSH 的接口。图片解码缓存的上限 NSH 已经自带：内存的十六分之一，最多 256 MiB。
- **暂时不做的**　安装包的正式签名（[#19](https://github.com/DejavuMoe/TypeDown/issues/19)）。

**Rust `nshm` 原生模块（Phase 2）**　只有当基准显示解析、索引或导出绘制存在明确瓶颈，并且 TypeScript 侧的优化已经用尽时才立项。没有数据支持就不写。
