<div align="center">
<img src="resources/icon.png" width="120" alt="TypeDown icon">
<h1>TypeDown</h1>
<p><strong>A native, zero-WebView cross-platform Markdown editor built for calm writing.</strong></p>
<p>English | <a href="README_CN.md">简体中文</a></p>
<p>
<a href="https://github.com/DejavuMoe/TypeDown/releases/latest"><img src="https://img.shields.io/github/v/release/DejavuMoe/TypeDown?label=release&color=2B4C7E" alt="Release"></a>
<a href="https://github.com/DejavuMoe/TypeDown/actions/workflows/ci.yml"><img src="https://github.com/DejavuMoe/TypeDown/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2B4C7E" alt="License: MIT"></a>
<img src="https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-555" alt="Platforms">
<img src="https://img.shields.io/badge/WebView-zero-2B4C7E" alt="Zero WebView">
</p>
<img src="docs/hero-en.png" width="860" alt="TypeDown editing a note with a formula, highlighted code and a flowchart">
</div>

## Why TypeDown

- **Pure native.** Windows, macOS and Linux draw the editor with system controls. No WebView, no DOM, no browser engine, no local server.
- **Small.** The Windows `TypeDown.exe` is 31.6 MB (30.2 MiB); the portable ZIP is 13.3 MB.
- **Fast where typing happens.** Typing in a 100,000-word document (554,111 UTF-16 units) takes 0.178 ms at P50 (0.176 ms median of 9 runs in v0.2.0). Ordinary keystrokes never rebuild the session, never round-trip the whole file and never touch the disk.
- **True live WYSIWYG.** Headings, lists, tables, tasks, math, diagrams and footnotes are laid out as you write. Press `Ctrl+/` (`⌘/`) to switch between the document and its Markdown source and keep typing where you left off.
- **Lossless Markdown.** What you did not edit is written back byte for byte: BOM, line endings, trailing whitespace, fences, lists, tables and standalone template shortcodes (`{{< ... >}}` / `{{% ... %}}`). Syntax it cannot parse losslessly stays as editable source.
- **Private by default.** No account, telemetry, cloud sync or online fonts. The network is used only when you want it: loading `http(s)` pictures (toggleable in *Preferences → Images*), optional single-image upload via local CLI tools or a Custom HTTP API (off by default in *Preferences → Images*), handing an `http`/`https`/`mailto` link you Ctrl/⌘-click to your system browser, and update checks, which ask nothing of the network until you press *Check for Updates* (or switch on *Check for Updates Automatically*, off by default). Updates read only the release manifest from the website or GitHub, accept it only with a valid Ed25519 signature, and send nothing about you. Switch off remote images, keep upload off and never check for updates for a strictly offline editor.

## Key features

| | |
| --- | --- |
| **Quiet window** | A full-height sidebar on the left lies on the same paper as the page, held off it by a hairline: the `≡` menu (consolidated into five groups: File, Edit, Paragraph, Format and View; macOS also carries a native Application menu with About, Updates and Preferences) at its top left, its own switch at the top right, and below them a file tree that lists only Markdown notes and the folders holding them until you ask for every file. The sidebar stays quiet for clean open files and marks only what needs attention: amber with unsaved edits, red when another program changed the file; a shut folder wears the most pressing one inside. Switching away from an unmodified file in the open folder closes its session automatically while keeping drafts, out-of-tree notes and navigation history intact. Drag a note or a folder onto another folder to move it, or pick the folder by name with *Move To…*; only the file moves, and the notification at the bottom right can undo it. Fold it away and the switch waits beside `≡`; find opens with Ctrl+F / ⌘F or from the `≡` menu and its bar stays at the top right of the page. A blank document starts with only a quiet blinking caret and no placeholder text. The title bar keeps only the document name (no status dot) and the window buttons: macOS and Windows 11 supply them, while on Windows 10 TypeDown draws an opaque, square frameless window with native DWM drop shadows and on Linux a transparent, rounded frameless window, each with its own minimize, maximize and close buttons and resizable edges. Settings sits right beside the outline's switch at the top right, on the side the outline opens from (both hide in Focus Mode). The four ways to see the page (reading, source, focus, typewriter) sit in a small frosted-glass capsule at the bottom left separated by a thin hairline, with active modes highlighted by a soft rounded pill, and the word count is a few quiet words at the bottom right (Focus Mode hides both until the pointer comes there). Typewriter Mode glides smoothly to center the caret with interruptible ease-out motion. Notifications and background export/upload progress anchor to the window's bottom-right corner on elevated paper cards level with the bottom-left capsule, smoothly yielding the word count while shown, stacking transient notices above ongoing tasks, and drawing a fine `2.5px` continuously animated progress line for determinate tasks. On the right, an outline set off by a hairline marks the section you are reading with a soft rounded pill—staying steady without flickering while you type—and says a quiet "No outline" when there are no headings; drag its edge to make it wider, double-click the edge to fit the longest heading, right-click to show headings only down to a level, and hover a heading that is cut short to read it whole. Each side glides in and out on its own and the page moves along with it. Preferences, menus, floating toolbars, adaptive link cards and toasts enter and exit with direction-aware composite scale and fade motion, slim scrollbars slide and fade on scroll with smooth wheel scrolling across lists and scroll panes, folders slide open and shut cleanly even on large trees with middle-truncated overflowing file and folder names, and another document comes from the side of its name. Every change takes effect at once, and nothing moves if your system is set to reduce motion. Focus Mode keeps only `≡`, and the text stays centred either way: half as wide as the window, from 668 to 960 points, or a width you choose. |
| **Reading mode** | `F7`, or the book at the bottom left, leaves only the text: no caret, no Markdown marks, no tools, and nothing you press or type can change the document. Reading Mode and Source Code Mode are mutually exclusive; Typewriter Mode pauses automatically in either mode and restores on return, while Focus Mode stays combinable. A plain click follows a link, Space turns the page, and text can still be selected, copied and searched. It stays on after a restart. |
| **Safe HTML** | The HTML that READMEs are made of (tables, centred pictures and badges, `<details>` disclosures, links) is drawn natively, with no WebView and no script ever run; `<script>`, event attributes and `javascript:` links are dropped. Click it to edit the source in place with a live preview. |
| **Diagrams** | Mermaid and Pele diagrams drawn in place at HiDPI resolution by the bundled [pele](https://github.com/obsidianmd/pele) engine, which loads only when the first diagram appears. Click a diagram and its source opens above it, while the picture stays and follows what you type. |
| **Math** | TeX formulas typeset offline onto crisp `<Canvas>` views (zero re-layout on theme switches), inline (`$...$`) and as multiline or standalone single-line (`$$...$$`) blocks with Source Mode highlighting and Enter conversion, supporting matrices, cases and aligned environments. |
| **Contents, and the way back** | A line of `[TOC]` shows as a table of contents you can press, and stays `[TOC]` in the file. After a jump by the outline, the contents, a link, a footnote or a search, `Alt+←` / `⌘[` returns to where you were reading and `Alt+→` / `⌘]` goes forward again; the side buttons of a mouse do the same. |
| **Footnotes and metadata** | Real footnotes (hover to preview, click to jump, `↩` to return; press a definition to edit it in place; links inside it open only with Ctrl/⌘ held, or with a plain click in reading mode). YAML or TOML front matter is a quiet block of monospaced text, edited in place. |
| **Inline syntax reveal** | With the caret strictly inside bold, italic, strikethrough, highlight, underline, inline code or a link (or anywhere in a heading, including offset 0), its Markdown delimiters (`# `–`###### `, `**`, `` ` ``, `[text](url)`, etc.) appear in place in a quiet ink while resting on outer boundaries stays quiet so lines never jump. Once open, moving to the outer delimiter edges keeps the run open so you can edit `#`s, change a link's address, or delete stars to drop the style; single-character spans reveal at their end so they remain editable. Press `Ctrl+K` / `⌘K` to insert or reveal an inline `[text](url)` link directly in both Rich and Source views (pre-filling clipboard URLs when present), while the selection toolbar's link button keeps opening the floating link card; pasting URLs inside shortcodes, quoted attributes, inline code, raw HTML tags or revealed link destinations stays plain text, and URLs inside `{{< ... >}}` / `{{% ... %}}` template shortcodes are shielded from GFM autolinking. A pair of HTML tags inside a line (`<kbd>Ctrl</kbd>`, `<abbr title="…">text</abbr>`, `<sub>`, `<sup>`, `<small>`, `<span>`) works the same way; lone, unpaired, empty and self-closing tags stay text. Showing them is not an edit, and saving, copying and exporting still give the document. |
| **Pictures** | Paste a screenshot without saving first: loose notes keep it in a TypeDown temp folder, notes in an open folder put it in `assets/`, `Note.assets` beside the note, or leave it at its original path—configured in *Preferences → Images* alongside the remote-image toggle. Optionally enable image upload (off by default, with independent saved configs per provider and automatic local fallback on failure or cancel) using locally installed CLI uploaders (`pail`, `picgo`, `piclist`, running without a shell with credentials kept by the tool) or a **Custom HTTP API** (`POST`/`PUT`, `multipart`/`binary`/`json`, URL & JSON placeholders, secret masking and backup redaction, JSON-path/plain-text/URL-template extraction, and 6 built-in presets for Lsky Pro v2, EasyImage 2.0, Chevereto, SM.MS, PicGo/PicList Server and Cloudflare Worker/PUT—see the [Image Upload Guide](docs/image-upload.md)). Standalone pictures and badge rows render at their own size, at most as wide as the text, expanding an in-flow single-line Markdown bar above the image when clicked. Inline images placed alongside prose text (such as stickers or emoji) render cleanly at text line height with baseline alignment, a floating hover preview card and a click-to-edit floating overlay—never breaking paragraph flow. |
| **Alerts, highlight and alignment** | All five GitHub Markdown Alerts (`> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`, with optional custom titles and blank `>` separator compatibility) render in quiet Icy-style paper cards with slash-command insertion and lossless round-trip. Highlights (`==text==` / `<mark>`) wear a natural dual-layer watercolor wash with crisp dark-mode contrast, and trailing block alignment attributes (`{.align-left}`, `{.align-center}`, `{.align-right}`, `{.align-justify}`) round-trip losslessly and carry through to exports. |
| **Code** | Local syntax colours for 24 languages, a one-click frosted-glass copy button revealed on block hover or focus (the icon swaps once copied, sitting side by side with the language chip on single-line blocks) and a quiet bottom-right language label at rest that expands into an interactive picker when the caret enters the block (hidden in Focus and Reading modes). The source view keeps the page's font, size and line height, and draws Markdown markers (`#`, fences, bullets, `>`, `**`, backticks, link brackets and addresses) in the secondary ink and headings in bold. |
| **Themes and fonts** | Warm Paper, Charcoal Ink and Kami Editorial (harmonized with built-in parchment exports while remaining decoupled from export templates), or follow the system. Interface, body and code faces are chosen separately from locally installed font stacks with lining-figure serif ordering (no bundled or web fonts), built-in exports use either each template's curated local pairing (automatically falling back to unified local sans when no local CJK serif is installed) or editor fonts, and no bitmap Song face is ever used. |
| **Export** | Five print-craft templates inspired by [Kami](https://github.com/tw93/Kami) (Editorial, Tech Spec, Social Card, Minimal Print and Report) for non-blocking, cancellable PDF (default `216 DPI`, selectable `144 / 216 / 300 DPI`, `A4` or `Letter`, toggleable calm running header and footer, booktabs tables, numbered `[TOC]` with two-pass PDF page numbers, YAML/TOML masthead or dedicated Report cover page), `2×` / `3×` long-image PNG (capped safely at 16,384 px) and 3:4 paginated Social Cards (`1242×1660`, 8 curated high-contrast paper palettes), printable HTML, plus plain text—with high-DPI diagram rendering and *Template Recommended* or *Follow Editor Fonts*. The text of a PDF can be selected, copied and searched, and its links, contents and footnotes can be clicked. For DOCX, EPUB and other formats, `≡ → File → Export Other…` opens a unified paper chooser (and *Preferences → Export* manages presets and custom templates) for locally installed `pandoc` and `weavon` (running without a shell on a temporary Markdown snapshot with automatic `--resource-path`, local-only `.webp` to `.png` staging transcoding, output container verification and warning surfacing); configured exporters remain searchable in the Command Palette. |
| **Keyboard first** | `/` slash commands, a command palette, a quick open that looks through note names and the text inside them at once, folder-wide search, find and replace with regex, every shortcut remappable with group filters and keycap badges in *Preferences → Shortcuts*, and portable JSON preferences export/import in *Preferences → General* (excluding machine-local logs and open sessions). Enter starts a paragraph, or writes a single line break if you choose that in *Preferences → General*. |
| **The system's own dialogs and tray** | Notes, folders and places to save are chosen in the system's file dialog, with your bookmarks, network places and recent files; it starts beside the note you are in. Drag a folder onto the page or pass its path at launch to open it in the sidebar. Closing the window quits, or leaves TypeDown in the tray (the menu bar on a Mac) if you choose that in *Preferences → General*. |
| **Copy for AI** | Gather a selection, a document or a folder into one clean context bundle on the clipboard. |
| **Safe saving** | Atomic writes, recovery drafts and local version history. After a restart every open document is back where you left it, caret and page. A document without unsaved edits follows what other programs write into its file; with unsaved edits it asks first. |
| **Signed updates** | *Preferences → Updates* checks the [website](https://typedown.wz.io) mirror or GitHub (you choose which is asked first; the other is used when it cannot be reached), shows formatted release notes, and installs and restarts (asking upfront about unsaved documents before downloading, with a continuous progress bar and dedicated restarting status), installs on quit, or skips that version. An update is accepted only when its manifest carries a valid Ed25519 signature of the key built into the app and the archive's size and SHA-256 match. Automatic checks are off by default and can run at every start, daily, weekly or monthly. Unsaved text is kept and comes back after the restart. A small dot on the Settings tool and the Updates tab marks a newer version. |
| **Diagnostics** | *Preferences → General → Diagnostics → Keep a Log* (off by default) writes `typedown.log` in the app's data folder: commands, file and folder names without paths, update states, warnings and errors, never document content. It keeps the latest 256 KB and is sent nowhere. |

<table>
<tr>
<td width="50%"><img src="docs/showcase-kami-en.png" alt="Kami Editorial theme"><br><sub><b>Kami Editorial</b>, off-white paper, ink-blue rules and warm code blocks</sub></td>
<td width="50%"><img src="docs/showcase-dark-en.png" alt="Charcoal Ink dark theme"><br><sub><b>Charcoal Ink</b>, the dark theme</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/showcase-rich-en.png" alt="Editing a Mermaid diagram in place"><br><sub><b>In-place diagrams</b>, source above, live preview below, saved as you type</sub></td>
<td width="50%"><img src="docs/themes.png" alt="Theme gallery in Preferences"><br><sub><b>Theme gallery</b> in Preferences (Chinese interface)</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/export-sheet.png" alt="Export template sheet"><br><sub><b>Five export templates</b>, picked before every export (Chinese interface)</sub></td>
<td width="50%"><img src="docs/export-editorial.png" alt="A page of the Editorial PDF"><br><sub><b>Editorial PDF</b>, warm Kami parchment A4 with booktabs tables and calm header/footer</sub></td>
</tr>
<tr>
<td colspan="2"><img src="docs/frameless-en.png" alt="The custom frameless window used on Windows 10 and Linux, with its own window buttons at the top right"><br><sub><b>Custom frameless window</b> on Windows 10 (opaque square frame with native DWM drop shadow) and Linux (transparent rounded corners), with minimize, maximize and close drawn by TypeDown</sub></td>
</tr>
</table>

The screenshots are rendered offscreen on Windows via `mise run shots` from isolated sample notes ([English](docs/sample.en.md), [中文](docs/sample.md)).

## Download and install

Get the latest build from [typedown.wz.io](https://typedown.wz.io) or [GitHub Releases](https://github.com/DejavuMoe/TypeDown/releases/latest). Both carry the same files.

| Platform | File |
| --- | --- |
| macOS (Apple Silicon) | `TypeDown-<version>-macos-aarch64.tar.gz`, unpack it and open `TypeDown.app` (locally ad-hoc signed, not notarized). Move it to Applications and run `xattr -dr com.apple.quarantine /Applications/TypeDown.app` in Terminal before you first open it |
| macOS (Intel) | From v0.1.22 on, `TypeDown-<version>-macos-x86_64.tar.gz`, opened the same way |
| Windows (x64) | `TypeDown-<version>-windows-x86_64-setup.exe` installer (with optional Markdown file association and folder context menu tasks, cleanly removed on uninstall), or `TypeDown-<version>-windows-x86_64.zip` portable (keep the whole unpacked folder; writes zero registry entries) |
| Linux (x64) | `TypeDown-<version>-x86_64.AppImage`: one file, run `chmod +x` on it and open it. From v0.1.26 on it brings its own GTK 4, for systems that have none or an older one, such as Ubuntu 22.04 and Debian 12; before that it is named `TypeDown-<version>-linux-x86_64.AppImage` and needs the system's. It does not update itself: it takes you to the download page, or an AppImage manager updates it. For GTK 4.14 or later (Ubuntu 24.04, Debian 13 or newer) there are also `TypeDown-<version>-linux-x86_64.tar.gz`, to unpack and launch from the unpacked folder (keep the whole folder), and `TypeDown-<version>-linux-x86_64.deb`: `sudo apt install ./TypeDown-<version>-linux-x86_64.deb`; to update, install the newer package the same way |

Each release lists `SHA256SUMS.txt`. Check a download with `sha256sum -c SHA256SUMS.txt --ignore-missing` (Linux), `shasum -a 256 -c SHA256SUMS.txt --ignore-missing` (macOS) or `Get-FileHash` (Windows). From v0.1.17 on, TypeDown can update itself (*Preferences → Updates*, or *Preferences → About* before v0.2.2); the releases also carry `latest.json`, `latest.json.sig` and `notes.zh.md` for that. Versions up to v0.1.16 have no updater, so update those by hand once from the same page.

macOS and Linux builds come from CI. The Windows build is the one tested by hand on a real machine for every release; see [#18](https://github.com/DejavuMoe/TypeDown/issues/18) for what is still unverified on macOS and Linux.

## Architecture and performance snapshot

Numbers are for `v0.2.7` (NSH `0.11.1`), release-mode benchmarks on a Windows 11 workstation. They vary from run to run; read them as orders of magnitude. Method and the full history (including the `v0.2.0` nine-run medians) are in [docs/design.md](docs/design.md#性能与可复现基准).

| Measure | Result |
| --- | --- |
| `TypeDown.exe` (Windows) | 31,638,016 bytes (31.6 MB); `TypeDown.zip` 13.3 MB |
| Typing in a 100k-word document | P50 0.178 ms, P95 0.516 ms |
| Parse that document | 148 ms |
| Rebuild index, find, jump | 20 ms, 5.4 ms, 2.8 ms |
| Search a folder of 400 notes | 85 ms |
| Typing inside a highlighted code block | P50 0.273 ms, P95 0.601 ms |
| Inline syntax reveal, 3,000 styled paragraphs (291,778 UTF-16 units) | caret into or out of a run P50 0.33 ms, P95 0.85 ms; typing in an open run P50 0.14 ms, P95 0.20 ms |
| Tests | 36 headless suites, 129 native UI tests, 5 benchmarks |

How it stays small and quiet:

- Layers are separate: `App.tsx` only assembles the native window; `src/` splits editor session, disk, Markdown round-trip, index, shortcuts and presentation.
- The native RichEditor owns caret, IME composition, undo and tables. Stats and outline share one index, rebuilt about 340 ms after you stop typing.
- Documents out of sight keep their editor session up to about 48 MB together (including retained sessions behind clean Source Mode tabs), which is some 22 notes of 9 KB. The clean ones there is no room for hibernate to text, caret and scroll position. Documents with unsaved edits, conflicts, saves in flight or active composition never hibernate. With 30 notes of 9 KB opened one after another TypeDown takes 166 MB on Windows 11, and 365 MB with 30 documents of 100 KB.
- Diagram, formula, highlight and text-measurement caches are capped by count and bytes; pele, the TeX math engine, export layout and heavy external-export paths load lazily on demand.
- What limits a document is what it is made of, more than its size. A file may be up to 8 MiB. One table of more than 6,000 cells, one list of more than 15,000 items, or about 40,000 paragraphs opens in the source view, which shows any of them at once; the switch still brings the page, up to about 20,000 cells or 30,000 items. The exact limits are in the [manual](docs/manual.md#大文稿).

More: [docs/design.md](docs/design.md) (Chinese) covers every module, the Markdown round-trip, saving and recovery, export and benchmarks. [docs/manual.md](docs/manual.md) is the user manual with the full shortcut table, and [docs/image-upload.md](docs/image-upload.md) documents local image storage, CLI uploaders and Custom HTTP API examples.

## Local development and verification

TypeDown is NSH, TypeScript and TSX. Node is only the build-time bootstrap for the checksum-verified [NSH](https://nsh.dev/) CLI; the app needs neither Node nor a browser.

```sh
mise install        # Node 24.22.1
mise run setup      # download and verify the pinned NSH tools
mise run dev        # run the app
mise run check      # type check + headless tests + docs consistency checks
mise run native     # native UI tests on the current platform
mise run bench      # release-mode 100k-word and writing benchmarks
mise run shots      # refresh docs screenshots offscreen via the native host
mise run build      # package this platform and verify the final permissions
```

Build on the target system. The CI workflow runs `native`, `bench` and `package` in parallel on `macos-15`, `windows-2025` and `ubuntu-24.04`, and `check` once on Linux; pushing a `v*` tag publishes the archives, the checksums and the signed update manifest, then updates the website. Project rules live in [AGENTS.md](AGENTS.md) (Chinese).

## Roadmap and credits

What comes next is planned in the [milestones](https://github.com/DejavuMoe/TypeDown/milestones), one for each version. A Rust native module comes only if profiling demands it. What each version brought is in [docs/roadmap.md](docs/roadmap.md).

Built on [NSH](https://nsh.dev/) (Apache-2.0), [pele](https://github.com/obsidianmd/pele) (MIT) for diagrams and [Lucide](https://lucide.dev/) icons (ISC). Export typography draws inspiration from [Kami](https://github.com/tw93/Kami) (MIT) and printed editorial layouts; TypeDown bundles no third-party fonts or assets. Shortcuts follow common Markdown-editor conventions. Full notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

TypeDown is released under the [MIT License](LICENSE).
