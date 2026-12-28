# TypeDown 图片保存与上传配置指南

TypeDown 默认将图片保存在本地，也支持在「偏好设置 → 图片」（*Preferences → Images*）中按需启用本机命令行工具（Pail、PicGo、PicList）或自定义 HTTP API 上传图床。本文汇总本地保存策略、各上传方式的完整配置参数、六个常见平台的复制即用示例，以及隐私与安全边界。

## 目录

- [偏好设置 → 图片](#偏好设置--图片)
- [本地保存与网络图片](#本地保存与网络图片)
- [上传方式与独立配置](#上传方式与独立配置)
- [Pail CLI（S3 / R2 / MinIO）](#pail-clis3--r2--minio)
- [PicGo CLI 与 PicList CLI](#picgo-cli-与-piclist-cli)
- [自定义 HTTP API 参数说明](#自定义-http-api-参数说明)
- [六个平台配置示例](#六个平台配置示例)
- [隐私、安全与可靠性](#隐私安全与可靠性)

## 偏好设置 → 图片

打开偏好设置（`⌘,` / `Ctrl+,`），左侧七个分类依次为：通用、外观、**图片**、导出、快捷键、更新、关于。所有与图片相关的设置集中在「**图片**（*Images*）」一页，分为三组：

1. **本地保存（*Local Storage*）**：设置已打开文件夹内文稿的默认本地图片落盘位置。
2. **网络图片（*Remote Images*）**：控制是否加载正文中的 `http://` / `https://` 远程图片。
3. **图片上传（*Image Upload*）**：选择上传方式、配置对应参数并决定是否在插入或粘贴图片时自动上传。

> 注：旧版「通用 → 网络与隐私」分组及「允许点击打开外部链接」开关已移除。正文与脚注中的 `http`、`https`、`mailto` 链接默认可直接按住 `⌘`（macOS）或 `Ctrl`（Windows / Linux）点按，或在阅读模式中直接点按交由系统浏览器打开。

## 本地保存与网络图片

### 文件夹内图片（*Folder Images*）

粘贴截图、拖入图片或通过「格式 → 插入图片…」插入 PNG、JPEG、GIF 或 WebP 图片（单张上限 8 MiB）时，本地保存行为如下：

| 选项 | 说明 |
| --- | --- |
| `assets/`（默认） | 在当前文稿所在目录创建 `assets/` 并保存图片，正文写入相对路径 `assets/文件名` |
| `同名.assets`（*Note.assets*） | 保存到与文稿同名的 `<文稿名>.assets/` 目录，正文写入相对路径 |
| `原路径`（*Original*） | 选取或拖入已有图片时保留原路径（同级时写相对路径）；粘贴的剪贴板截图写入临时目录 |

未命名草稿、单独打开的文稿或所开文件夹以外的文稿，粘贴的截图会存进 TypeDown 临时目录，无需先保存文稿。本地保存时，同名且内容完全一致的图片只留一份，同名但内容不同时自动编号。

### 允许加载远程图片（*Load Pictures from the Web*）

- **开启（默认）**：显示正文中的 `http://` 与 `https://` 图片，仅以 `GET` 读取图片本身并交由原生组件解码；网络图片保留原始地址，不会下载进本地 `assets/`。
- **关闭**：不再发起任何远程图片请求，正文在原位显示一枚可点击复制地址的标签。

## 上传方式与独立配置

在「偏好设置 → 图片 → 图片上传（*Image Upload*）」中：

- **上传方式（*Uploader*）**：提供五个选项——`关闭`（*Off*）、`Pail`、`PicGo`、`PicList`、`自定义 API`（*Custom API*）。
- **各方式独立保存**：Pail、PicGo、PicList 与自定义 API 的配置彼此独立持久化。在几种方式之间切换，或临时切回「关闭」，均不会丢失已填参数。
- **插入或粘贴时自动上传（*Auto-Upload on Insert & Paste*）**：默认关闭。打开后，向文稿插入或粘贴本地图片时会先上传并写入返回的 `https://` / `http://` 地址；未开启时仅保存在本地。
- **自动回退**：无论网络超时、接口报错还是手动点击取消，TypeDown 都会自动回退到本地保存，不会丢失图片。

## Pail CLI（S3 / R2 / MinIO）

[Pail](https://github.com/DejavuMoe/pail) 是面向 S3、Cloudflare R2、MinIO 及兼容对象存储的命令行工具。TypeDown 直接调用本机已安装的 `pail`（不经过 shell；macOS 会依次探测系统 `PATH`、`/opt/homebrew/bin/pail` 与 `/usr/local/bin/pail`），凭据由 Pail 自行托管在系统钥匙串（OS Keychain）或本机配置中，TypeDown 不保存对象存储密钥。

### 1. 在终端完成 Pail 初始化

安装 `pail` 后，在终端配置好账号凭据、自定义 CDN 域名（可选）并先手工验证一次上传与取链：

```sh
pail version
pail cp ./test.png s3://my-bucket/notes/test.png
pail url --kind cdn s3://my-bucket/notes/test.png
```

### 2. 在 TypeDown 中填写字段

进入「偏好设置 → 图片 → 图片上传」，将「上传方式」选为 **Pail**：

| 字段 | 英文标签 | 说明 |
| --- | --- | --- |
| 存储桶 | *Bucket* | 必填。S3 / R2 / MinIO 存储桶名称（无需写 `s3://` 前缀） |
| 路径前缀 | *Path Prefix* | 可选。对象键前缀，例如 `blog/images`，会自动拼接在文件名之前 |
| 链接类型 | *URL Kind* | `默认`（*Default*）、`CDN` 或 `公开`（*Public*），对应 `pail url --kind` |
| 同名冲突 | *On Conflict* | `默认`（*Default*）、`重命名`（*Rename*）、`覆盖`（*Overwrite*）或 `跳过`（*Skip*），对应 `pail cp --conflict` |
| 账号 | *Account* | 可选。多账号时指定 Pail 账号名，对应 `--account <name>` |
| 命令行状态 | *CLI Status* | 点击 **检测（*Test*）** 验证本机 `pail` 可执行性与存储桶配置 |

配置示例（Cloudflare R2 搭配 CDN 域名）：

- **存储桶**：`typedown-media`
- **路径前缀**：`notes`
- **链接类型**：`CDN`
- **同名冲突**：`重命名`
- **账号**：`r2-main`（单账号可留空）

## PicGo CLI 与 PicList CLI

如果你已经在使用 [PicGo-Core](https://github.com/PicGo/PicGo-Core) 或 [PicList-Core](https://github.com/Kuingsmile/PicList-Core) 命令行版，可以直接在 TypeDown 中复用现有图床配置与插件。

### 1. 安装并配置 CLI

```sh
# 二选一：安装 PicGo CLI 或 PicList CLI
npm install -g picgo
# 或
npm install -g piclist

# 按交互提示选择图床并填写凭据
picgo set uploader
# 或
piclist set uploader

# 验证命令行上传能输出有效的 http(s) 图片链接
picgo u ./test.png
```

请确保 `picgo` 或 `piclist` 在系统 `PATH` 中；macOS 也会自动探测 `/opt/homebrew/bin/` 与 `/usr/local/bin/`。

### 2. 在 TypeDown 中启用

进入「偏好设置 → 图片 → 图片上传」，将「上传方式」选为 **PicGo** 或 **PicList**，点击 **检测（*Test*）** 核对「命令行状态（*CLI Status*）」与版本号，再开启「插入或粘贴时自动上传」。

TypeDown 上传时直接执行 `picgo u <file>` 或 `piclist u <file>`（不经过 shell），自动识别 JSON 输出与 `[PicGo SUCCESS]` / `[PicList SUCCESS]` 标准输出中的链接。

> 提示：如果本机已经运行 PicGo 或 PicList 桌面应用并开启了内置 Server（默认 `http://127.0.0.1:36677/upload`），无需单独安装 CLI，可直接选用下方「自定义 API」中的 **PicGo / PicList Server** 预设。

## 自定义 HTTP API 参数说明

将「上传方式」选为 **自定义 API（*Custom API*）** 后，可直接对接任意提供 HTTP `POST` / `PUT` 接口的自建图床、云存储网关、本地上传服务或 Cloudflare Worker。

### 参数参考

| 字段 | 英文标签 | 说明 |
| --- | --- | --- |
| 常用预设 | *Presets* | 内置 6 套常用平台模板，点击即可填入字段，再替换域名与凭据 |
| 接口地址 | *Endpoint URL* | 必填，仅允许 `http://` 或 `https://`。支持路径占位符（见下表） |
| 请求方法 | *HTTP Method* | `POST` 或 `PUT` |
| 请求体格式 | *Request Body* | `Multipart`（表单文件）、`二进制`（*Binary*，原始图片字节）或 `JSON`（JSON 模板） |
| 文件字段名 | *File Field* | `Multipart` 模式下的表单文件字段名，例如 `file`、`image`、`source`、`smfile` |
| 附加表单字段 | *Extra Form Fields* | `Multipart` 模式下的额外文本表单字段，例如 `token`、`strategy_id` 等 |
| JSON 请求体模板 | *JSON Body Template* | `JSON` 模式下的请求体模板，支持图片与路径占位符（见下表） |
| 请求头 | *Headers* | 自定义请求头，如 `Authorization`、`X-API-Key`、`Accept` |
| 响应解析 | *Response Mode* | `JSON`（按路径提取）、`纯文本`（*Plain Text*，直接提取链接）或 `URL 模板`（*URL Template*） |
| JSON 路径 | *JSON Path* | `JSON` 模式下的字段路径，支持点号、数组下标与 `\|\|` 回退链（如 `data.links.url`、`result[0]`、`data.url \|\| images`） |
| URL 模板 | *URL Template* | `URL 模板` 模式下拼接最终图片链接的模板，支持接口地址占位符与 `{response}` |
| URL 前缀 | *URL Prefix* | 可选。当接口只返回相对路径或文件名时，自动在其前拼接此域名/路径前缀 |
| 接口测试 | *API Test* | 点击 **测试上传（*Test Upload*）** 发送一张 1×1 测试 PNG，检查连通性与返回链接解析 |

### 可用占位符

| 适用位置 | 占位符 | 含义 |
| --- | --- | --- |
| 接口地址、URL 模板 | `{filename}` | 清理后的完整文件名（含扩展名），如 `diagram.png` |
| 接口地址、URL 模板 | `{name}` | 不含扩展名的文件主名，如 `diagram` |
| 接口地址、URL 模板 | `{ext}` | 不含点号的小写扩展名，如 `png`、`jpg`、`gif`、`webp` |
| 接口地址、URL 模板 | `{uuid}` | 本次上传生成的随机唯一标识 |
| 接口地址、URL 模板 | `{year}`、`{month}`、`{day}` | 当前日期的四位年份、两位月份、两位日期（如 `2026`、`08`、`15`） |
| 接口地址、URL 模板 | `{timestamp}` | Unix 毫秒时间戳 |
| URL 模板专用 | `{response}` | 接口响应正文文本（去除首尾空白） |
| JSON 请求体模板 | `{base64}` | 图片内容的纯 Base64 字符串 |
| JSON 请求体模板 | `{dataUrl}` | 完整 Data URL（`data:<mime>;base64,<base64>`） |
| JSON 请求体模板 | `{filename}`、`{name}`、`{ext}`、`{mime}` | 文件名、主名、扩展名、MIME 类型（如 `image/png`） |
| JSON 请求体模板 | `{path}` | 待上传图片的本机文件路径（用于 PicGo / PicList 本地服务等） |

### 敏感字段保护

- 在 **请求头** 与 **附加表单字段** 中，名称包含 `Authorization`、`Token`、`Key`、`Secret`、`Password`、`Cookie`（不区分大小写）的条目，在设置界面默认以掩码隐藏，可点击行旁的显示/隐藏按钮核对。
- 在「偏好设置 → 通用 → 配置备份」导出 JSON 时，上述敏感请求头、敏感表单字段，以及接口地址中的敏感查询参数与 `user:pass@` 凭据会自动脱敏清空，不会写入备份文件。

## 六个平台配置示例

以下六个示例与「偏好设置 → 图片 → 自定义 API → 常用预设（*Presets*）」完全一致。在界面中选择对应预设后，按需替换示例域名与你的令牌即可使用。

### 1. Lsky Pro v2（兰空图床）

适合自建兰空图床 v2（API v1）。在 Lsky Pro 后台获取 Bearer Token 后填入请求头。

| 配置项 | 值 |
| --- | --- |
| 接口地址 | `https://img.example.com/api/v1/upload` |
| 请求方法 | `POST` |
| 请求体格式 | `Multipart` |
| 文件字段名 | `file` |
| 请求头 | `Authorization: Bearer <你的 Token>`<br>`Accept: application/json` |
| 响应解析 | `JSON` |
| JSON 路径 | `data.links.url` |

> 如需指定存储策略或相册，可在「附加表单字段」添加 `strategy_id` 或 `album_id`。

### 2. EasyImage 2.0（简单图床）

适合自建 EasyImage 2.0，凭据通过表单字段 `token` 传递。

| 配置项 | 值 |
| --- | --- |
| 接口地址 | `https://img.example.com/api/index.php` |
| 请求方法 | `POST` |
| 请求体格式 | `Multipart` |
| 文件字段名 | `image` |
| 附加表单字段 | `token: <你的 Token>` |
| 响应解析 | `JSON` |
| JSON 路径 | `url` |

### 3. Chevereto

适合 Chevereto v3 / v4 官方上传接口，使用 `X-API-Key` 请求头鉴权。

| 配置项 | 值 |
| --- | --- |
| 接口地址 | `https://img.example.com/api/1/upload` |
| 请求方法 | `POST` |
| 请求体格式 | `Multipart` |
| 文件字段名 | `source` |
| 请求头 | `X-API-Key: <你的 API Key>` |
| 响应解析 | `JSON` |
| JSON 路径 | `image.url` |

### 4. SM.MS

适合 SM.MS v2 API。JSON 路径使用 `||` 回退链：首次上传取 `data.url`，图片已存在（`image_repeated`）时自动回退取 `images`。

| 配置项 | 值 |
| --- | --- |
| 接口地址 | `https://sm.ms/api/v2/upload` |
| 请求方法 | `POST` |
| 请求体格式 | `Multipart` |
| 文件字段名 | `smfile` |
| 请求头 | `Authorization: <你的 Secret Token>` |
| 响应解析 | `JSON` |
| JSON 路径 | `data.url \|\| images` |

### 5. PicGo / PicList 本地服务（Server）

适合本机已运行的 PicGo 或 PicList 桌面应用（在 PicGo/PicList 设置中确认已启用内置 Server，默认监听 `127.0.0.1:36677`）。TypeDown 通过 `{path}` 传入单张图片的本机路径，由本地服务完成图床上传。

| 配置项 | 值 |
| --- | --- |
| 接口地址 | `http://127.0.0.1:36677/upload` |
| 请求方法 | `POST` |
| 请求体格式 | `JSON` |
| JSON 请求体模板 | `{"list":["{path}"]}` |
| 响应解析 | `JSON` |
| JSON 路径 | `result[0]` |

> 如果修改过 PicGo / PicList 桌面端监听端口或启用了鉴权密钥，请相应调整接口地址与查询参数/请求头。

### 6. Cloudflare Worker / WebDAV 原始 PUT

适合自建 Cloudflare Worker（直写 R2）、WebDAV 或支持原始二进制 `PUT` 上传的对象存储网关。接口本身若只返回 `200 OK` 而不返回链接，可直接用「URL 模板」拼出对应的公开 CDN 地址。

| 配置项 | 值 |
| --- | --- |
| 接口地址 | `https://upload.example.com/{year}/{month}/{uuid}.{ext}` |
| 请求方法 | `PUT` |
| 请求体格式 | `二进制`（*Binary*） |
| 请求头 | `Authorization: Bearer <你的密钥>` |
| 响应解析 | `URL 模板`（*URL Template*） |
| URL 模板 | `https://cdn.example.com/{year}/{month}/{uuid}.{ext}` |

> 同一次上传中，`接口地址` 与 `URL 模板` 里的 `{uuid}`、`{year}`、`{month}`、`{day}`、`{timestamp}` 与 `{ext}` 共享同一组生成值，保证写入路径与最终 CDN 链接一致。

## 隐私、安全与可靠性

- **默认关闭、单图触发**：图片上传默认处于关闭状态；开启后也仅在你主动插入或粘贴某张图片时上传该单张文件，绝不扫描或后台上传整个文件夹。
- **最小网络与进程权限**：`nsh.json` 的 `capabilities.network.http` 仅放行 `http` 与 `https` 的 `GET`、`POST`、`PUT`；外部 CLI 仅经 `capabilities.process.execute` 白名单精确调用本机 `pail`、`picgo`、`piclist`（不含 shell、参数按数组传递）。
- **返回地址校验**：上传器返回的地址必须经过严格的 `http://` 或 `https://` 校验（拒绝 `javascript:`、`file:` 等非网络协议），并自动对括号进行百分号编码以保护 Markdown `![](url)` 语法。
- **超时、可取消与本地兜底**：上传期间窗口右下角卡片显示进度与「取消」按钮；遇到网络超时、认证失败、服务不可用或手动取消时，TypeDown 会提示原因并自动改存本地，确保写作不中断、图片不丢失。
- **凭据不外泄**：Pail / PicGo / PicList 的密钥保存在各自工具或系统钥匙串中；自定义 API 的敏感请求头与表单字段在界面掩码显示，导出偏好设置备份 JSON 时自动脱敏移除敏感字段与链接凭据。

[用户手册](manual.md) · [设计与性能](design.md) · [功能与验证](roadmap.md)
