# Third-party notices

TypeDown's own code is distributed under the [MIT License](LICENSE). The following components retain their respective licenses.

## NSH 0.11.0

Copyright 2026 Longbridge <https://longbridge.com>

TypeDown uses the TypeScript SDK, native desktop runtime, editor components and packaging tools from the [NSH release](https://github.com/longbridge/nsh/releases/tag/v0.11.0). NSH is licensed under the Apache License, Version 2.0. See the [included license](resources/LICENSE-NSH) and the [upstream license](https://github.com/longbridge/nsh/blob/v0.11.0/LICENSE-APACHE).

The development script checks the SHA-256 of the downloaded archives against [the pinned release manifest](scripts/nsh-release.json). The desktop CLI packages the target runtime with the application. Retain the license files and any additional notices supplied by the target runtime when redistributing it.

## Lucide 1.94.0

Copyright (c) 2026 Lucide Icons and Contributors

The interface uses 61 icons from [Lucide](https://lucide.dev/icons/) under the ISC License. [resources/lucide/LICENSE](resources/lucide/LICENSE) holds the ISC text and, for the icons Lucide derived from the Feather project, a second notice: the MIT License, Copyright (c) 2013-present Cole Bemis. The SVGs in [resources/lucide](resources/lucide/) were taken from the npm package [lucide-static 1.94.0](https://www.npmjs.com/package/lucide-static/v/1.94.0) under their Lucide names. TypeDown changed two things: the stroke width is set to 1.75, and the comment and the `class` attribute of each file are removed. TypeDown loads these files locally and applies interface colors at render time. The application icon is the project's own asset.

## pele 1.13.0

Copyright (c) 2026 kepano

TypeDown draws Mermaid diagrams with [pele](https://github.com/obsidianmd/pele) under the [MIT License](resources/pele/LICENSE). [src/vendor/pele.js](src/vendor/pele.js) is the unmodified `dist/pele.js` of the npm package `pele@1.13.0` (SHA-256 `37bea5005aa6d2dde929032ced5d2958cf642667cbc1fe675f9dfacf4ba15a51`); [src/vendor/pele.d.ts](src/vendor/pele.d.ts) declares the part of its interface TypeDown calls. The bundle runs offline inside the application: it reads no network, fonts or scripts, and TypeDown turns its SVG into plain colors before drawing it.

pele includes the `rotate-ccw` icon of [Lucide](https://lucide.dev) v1.14.0, Copyright (c) 2026 Lucide Icons and Contributors, under the ISC License. Its notice follows the MIT text in [resources/pele/LICENSE](resources/pele/LICENSE).

## Kami

TypeDown's built-in print and card export typography draws design and layout inspiration from [Kami](https://github.com/tw93/Kami), licensed under the MIT License. TypeDown bundles no fonts or assets from Kami and relies exclusively on local system and user-selected fonts.

The Linux AppImage starts with the [AppImage type 2 runtime](https://github.com/AppImage/type2-runtime/releases/tag/20251108), licensed under the MIT License. It is statically linked with musl, libfuse (LGPL 2.1), squashfuse, zstd and zlib; [its license file](https://github.com/AppImage/type2-runtime/blob/main/LICENSE) lists their terms.

The desktop bundles include the TypeDown, NSH, Lucide and pele license texts. Development tools such as mise and Node.js run on the build machine only.
