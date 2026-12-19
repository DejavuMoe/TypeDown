# Third-party notices

TypeDown's own code is distributed under the [MIT License](LICENSE). The following components retain their respective licenses.

## NSH 0.10.1

Copyright 2026 Longbridge <https://longbridge.com>

TypeDown uses the TypeScript SDK, native desktop runtime, editor components and packaging tools from the [NSH release](https://github.com/longbridge/nsh/releases/tag/v0.10.1). NSH is licensed under the Apache License, Version 2.0. See the [included license](resources/LICENSE-NSH) and the [upstream license](https://github.com/longbridge/nsh/blob/v0.10.1/LICENSE-APACHE).

The development script checks the SHA-256 of the downloaded archives against [the pinned release manifest](scripts/nsh-release.json). The desktop CLI packages the target runtime with the application. Retain the license files and any additional notices supplied by the target runtime when redistributing it.

## Kubai Icons · Line

Copyright (c) 2026 Kubai087 and the Kubai Icons contributors

The interface uses 17 [Kubai Line icons](https://icons.kubai.design/docs/static/) under the [MIT License](resources/kubai/LICENSE). The SVGs in [resources/kubai](resources/kubai/) were extracted from the icon data in [@iconify-json/kubai-line 1.2.3](https://www.npmjs.com/package/@iconify-json/kubai-line/v/1.2.3). TypeDown loads these files locally and applies interface colors at render time. The application icon is the project's own asset.

The desktop bundles include the TypeDown, NSH and Kubai license texts. Development tools such as mise and Node.js run on the build machine only.
