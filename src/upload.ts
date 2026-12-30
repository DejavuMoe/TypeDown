import { lstat, mkdir, readFile, rmdir, unlink, writeFile } from 'fs/promises'
import { homedir } from 'os'
import { join } from 'path'
import process from 'process'
import { PICTURE_BOUNDS, PICTURE_KIND_ERROR, PICTURE_LIMIT, basename, local, storedPictureKind, uniqueId } from './disk'
import { log } from './log'
import { isSecretSlotRef, isUnsetSensitiveValue, resolveSecret, stageSecret } from './secrets'

// Local CLI image uploader allowed by `nsh.json` (`capabilities.process.execute`) plus optional user-configured
// Custom HTTP API uploads (`POST`/`PUT` over `http(s)://`, allowed by `capabilities.network.http`).
export type ImageUploader = 'none' | 'pail' | 'custom'
export type UploadCli = 'pail'
export type PailUrlKind = '' | 'cdn' | 'public'
export type PailConflict = '' | 'skip' | 'overwrite' | 'rename' | 'newer' | 'different_size'
export type CustomUploadMethod = 'POST' | 'PUT'
export type CustomUploadBodyMode = 'multipart' | 'binary' | 'json'
export type CustomUploadResponseMode = 'json' | 'text' | 'template'
export type CustomUploadPair = { key: string; value: string }

export type CustomUploadConfig = {
  preset: string
  url: string
  method: CustomUploadMethod
  bodyMode: CustomUploadBodyMode
  fileField: string
  headers: CustomUploadPair[]
  formFields: CustomUploadPair[]
  jsonTemplate: string
  responseMode: CustomUploadResponseMode
  responsePath: string
  urlTemplate: string
  urlPrefix: string
}

export type UploadHttpPreset = {
  id: string
  nameZh: string
  nameEn: string
  noteZh: string
  noteEn: string
  config: CustomUploadConfig
}

export type ImageUploadPrefs = {
  imageUploader: ImageUploader
  imageAutoUpload: boolean
  pailBucket: string
  pailPrefix: string
  pailAccount: string
  pailUrlKind: PailUrlKind
  pailConflict: PailConflict
  customUpload: CustomUploadConfig
}

export type ImageUploadConfig = {
  provider: ImageUploader
  autoUpload: boolean
  pailBucket: string
  pailPrefix: string
  pailAccount: string
  pailUrlKind: PailUrlKind
  pailConflict: PailConflict
  customUpload?: CustomUploadConfig
}

export type UploadProbe =
  | { tool: UploadCli; ok: true; command: string; version: string }
  | { tool: UploadCli; ok: false; reason: 'missing' | 'denied' | 'error'; message?: string }

export type UploadRunOptions = { cwd?: string; timeoutMs?: number; signal?: AbortSignal }
export type UploadRunner = (command: string, args: string[], options?: UploadRunOptions) =>
  Promise<{ code?: number | null; signal?: string | null; stdout: string; stderr: string }>

export type UploadFetcher = (input: string, init?: RequestInit) => Promise<Response>

export type UploadPicture = { name: string; data: Uint8Array | string }
export type UploadImageOptions = {
  runner?: UploadRunner
  fetcher?: UploadFetcher
  os?: string
  tempBase?: string | null
  docDir?: string
  timeoutMs?: number
  signal?: AbortSignal
  now?: Date
  uuid?: () => string
  t?: (zh: string, en: string) => string
}

export const UPLOAD_EXECUTE = [
  'pail',
  '/opt/homebrew/bin/pail', '/usr/local/bin/pail',
] as const

export const UPLOAD_TOOLS: Record<UploadCli, { label: string }> = {
  pail: { label: 'Pail' },
}

export const CUSTOM_UPLOAD_DEFAULTS: CustomUploadConfig = {
  preset: '',
  url: '',
  method: 'POST',
  bodyMode: 'multipart',
  fileField: 'file',
  headers: [],
  formFields: [],
  jsonTemplate: '{"file":"{base64}","filename":"{filename}"}',
  responseMode: 'json',
  responsePath: 'data.url || url',
  urlTemplate: '',
  urlPrefix: '',
}

export const UPLOAD_HTTP_PRESETS: readonly UploadHttpPreset[] = [
  {
    id: 'lsky',
    nameZh: 'Lsky Pro v2',
    nameEn: 'Lsky Pro v2',
    noteZh: '兰空图床 v2 API（Bearer Token）',
    noteEn: 'Lsky Pro v2 API (Bearer token)',
    config: {
      preset: 'lsky',
      url: 'https://img.example.com/api/v1/upload',
      method: 'POST',
      bodyMode: 'multipart',
      fileField: 'file',
      headers: [
        { key: 'Authorization', value: '' },
        { key: 'Accept', value: 'application/json' },
      ],
      formFields: [],
      jsonTemplate: '',
      responseMode: 'json',
      responsePath: 'data.links.url',
      urlTemplate: '',
      urlPrefix: '',
    },
  },
  {
    id: 'easyimage',
    nameZh: 'EasyImage 2.0',
    nameEn: 'EasyImage 2.0',
    noteZh: '简单图床 2.0 表单 Token 上传',
    noteEn: 'EasyImage 2.0 multipart token upload',
    config: {
      preset: 'easyimage',
      url: 'https://img.example.com/api/index.php',
      method: 'POST',
      bodyMode: 'multipart',
      fileField: 'image',
      headers: [],
      formFields: [{ key: 'token', value: '' }],
      jsonTemplate: '',
      responseMode: 'json',
      responsePath: 'url',
      urlTemplate: '',
      urlPrefix: '',
    },
  },
  {
    id: 'chevereto',
    nameZh: 'Chevereto',
    nameEn: 'Chevereto',
    noteZh: 'Chevereto v4 API（X-API-Key）',
    noteEn: 'Chevereto v4 API (X-API-Key)',
    config: {
      preset: 'chevereto',
      url: 'https://img.example.com/api/1/upload',
      method: 'POST',
      bodyMode: 'multipart',
      fileField: 'source',
      headers: [{ key: 'X-API-Key', value: '' }],
      formFields: [],
      jsonTemplate: '',
      responseMode: 'json',
      responsePath: 'image.url',
      urlTemplate: '',
      urlPrefix: '',
    },
  },
  {
    id: 'smms',
    nameZh: 'SM.MS',
    nameEn: 'SM.MS',
    noteZh: 'SM.MS v2 API（自动兼容重复图片回退）',
    noteEn: 'SM.MS v2 API (with duplicate-image fallback)',
    config: {
      preset: 'smms',
      url: 'https://sm.ms/api/v2/upload',
      method: 'POST',
      bodyMode: 'multipart',
      fileField: 'smfile',
      headers: [{ key: 'Authorization', value: '' }],
      formFields: [],
      jsonTemplate: '',
      responseMode: 'json',
      responsePath: 'data.url || images',
      urlTemplate: '',
      urlPrefix: '',
    },
  },
  {
    id: 'picgo-server',
    nameZh: 'PicGo / PicList Server',
    nameEn: 'PicGo / PicList Server',
    noteZh: '本机 PicGo / PicList 内置 HTTP 服务',
    noteEn: 'Local PicGo / PicList HTTP server',
    config: {
      preset: 'picgo-server',
      url: 'http://127.0.0.1:36677/upload',
      method: 'POST',
      bodyMode: 'json',
      fileField: 'file',
      headers: [],
      formFields: [],
      jsonTemplate: '{"list":["{path}"]}',
      responseMode: 'json',
      responsePath: 'result[0]',
      urlTemplate: '',
      urlPrefix: '',
    },
  },
  {
    id: 'worker-put',
    nameZh: 'Cloudflare Worker / PUT',
    nameEn: 'Cloudflare Worker / PUT',
    noteZh: '原始二进制 PUT 上传并用模板拼接链接',
    noteEn: 'Raw binary PUT upload with URL template',
    config: {
      preset: 'worker-put',
      url: 'https://upload.example.com/{year}/{month}/{uuid}.{ext}',
      method: 'PUT',
      bodyMode: 'binary',
      fileField: 'file',
      headers: [{ key: 'Authorization', value: '' }],
      formFields: [],
      jsonTemplate: '',
      responseMode: 'template',
      responsePath: '',
      urlTemplate: 'https://cdn.example.com/{year}/{month}/{uuid}.{ext}',
      urlPrefix: '',
    },
  },
] as const

export function cloneCustomUploadConfig(source: CustomUploadConfig = CUSTOM_UPLOAD_DEFAULTS): CustomUploadConfig {
  return {
    preset: source.preset,
    url: source.url,
    method: source.method,
    bodyMode: source.bodyMode,
    fileField: source.fileField,
    headers: source.headers.map(h => ({ key: h.key, value: h.value })),
    formFields: source.formFields.map(f => ({ key: f.key, value: f.value })),
    jsonTemplate: source.jsonTemplate,
    responseMode: source.responseMode,
    responsePath: source.responsePath,
    urlTemplate: source.urlTemplate,
    urlPrefix: source.urlPrefix,
  }
}

export const IMAGE_UPLOAD_DEFAULTS: ImageUploadPrefs = {
  imageUploader: 'none',
  imageAutoUpload: false,
  pailBucket: '',
  pailPrefix: '',
  pailAccount: '',
  pailUrlKind: '',
  pailConflict: '',
  customUpload: cloneCustomUploadConfig(),
}

const MAX_IMAGE_BYTES = PICTURE_LIMIT
const MAX_RESPONSE_BYTES = 1 << 20
const MAX_PAIRS = 32
const DEFAULT_UPLOAD_TIMEOUT = 30_000
const TEST_UPLOAD_TIMEOUT = 15_000
const PROBE_TIMEOUT = 3_000
const ANSI_ESCAPE = /\x1b\[[0-9;?]*[a-zA-Z]/g
const CONTROL_CHARS = /[\0-\x1f\x7f]/g
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const SENSITIVE_FIELD_RE = /(?:authorization|token|key|secret|password|passwd|cookie)/i
const URL_PLACEHOLDER_RE = /\{(filename|name|ext|uuid|year|month|day|timestamp)\}/g
const TEMPLATE_PLACEHOLDER_RE = /\{(filename|name|ext|uuid|year|month|day|timestamp|response)\}/g
const JSON_PLACEHOLDER_RE = /\{(base64|dataUrl|filename|name|ext|mime|path|uuid|year|month|day|timestamp)\}/g

// Valid 1×1 transparent RGBA PNG used by `testUploader` for Custom HTTP API probes.
const PROBE_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
])

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.apng': 'image/apng',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.jpe': 'image/jpeg',
  '.pjpeg': 'image/jpeg',
  '.pjp': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.dib': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.svgz': 'image/svg+xml',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
}

export const isLegacyPicGoUploader = (v: unknown): v is 'picgo' | 'piclist' =>
  v === 'picgo' || v === 'piclist'
export const isImageUploader = (v: unknown): v is ImageUploader =>
  v === 'none' || v === 'pail' || v === 'custom'
export const isUploadCli = (v: unknown): v is UploadCli =>
  v === 'pail'
export const isPailUrlKind = (v: unknown): v is PailUrlKind =>
  v === '' || v === 'cdn' || v === 'public'
export const isPailConflict = (v: unknown): v is PailConflict =>
  v === '' || v === 'skip' || v === 'overwrite' || v === 'rename' || v === 'newer' || v === 'different_size'
export const isCustomUploadMethod = (v: unknown): v is CustomUploadMethod =>
  v === 'POST' || v === 'PUT'
export const isCustomUploadBodyMode = (v: unknown): v is CustomUploadBodyMode =>
  v === 'multipart' || v === 'binary' || v === 'json'
export const isCustomUploadResponseMode = (v: unknown): v is CustomUploadResponseMode =>
  v === 'json' || v === 'text' || v === 'template'

// Matches Authorization, *Token*, *Key*, *Secret*, *Password*, *Cookie* for UI masking and backup redaction.
export const isSensitiveField = (name: string): boolean => SENSITIVE_FIELD_RE.test(name.trim())

export function cleanPailBucket(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(CONTROL_CHARS, '').trim().replace(/^s3:\/\//i, '').replace(/^\/+|\/+$/g, '').slice(0, 128)
}

export function isValidPailBucket(raw: string): boolean {
  const bucket = cleanPailBucket(raw)
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(bucket) && !bucket.includes('..')
}

export function cleanPailPrefix(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const parts = raw.replace(CONTROL_CHARS, '').trim().replace(/\\/g, '/').split('/')
    .map(part => part.trim()).filter(part => part && part !== '.' && part !== '..')
  return parts.join('/').slice(0, 256)
}

export function cleanPailAccount(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(CONTROL_CHARS, '').trim().replace(/\s+/g, '').replace(/^-+/, '').slice(0, 128)
}

function cleanPairList(raw: unknown): CustomUploadPair[] {
  if (!Array.isArray(raw)) return []
  const out: CustomUploadPair[] = []
  for (const item of raw) {
    if (out.length >= MAX_PAIRS) break
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const key = typeof rec.key === 'string' ? rec.key.replace(CONTROL_CHARS, '').trim().slice(0, 128) : ''
    const value = typeof rec.value === 'string' ? rec.value.replace(CONTROL_CHARS, '').slice(0, 2048) : ''
    if (!key && !value) continue
    out.push({ key, value })
  }
  return out
}

export function cleanCustomUploadConfig(raw: unknown): CustomUploadConfig {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const preset = typeof src.preset === 'string' && UPLOAD_HTTP_PRESETS.some(p => p.id === src.preset) ? src.preset : ''
  const url = typeof src.url === 'string' ? src.url.replace(CONTROL_CHARS, '').trim().slice(0, 2048) : ''
  const method = isCustomUploadMethod(src.method) ? src.method : CUSTOM_UPLOAD_DEFAULTS.method
  const bodyMode = isCustomUploadBodyMode(src.bodyMode) ? src.bodyMode : CUSTOM_UPLOAD_DEFAULTS.bodyMode
  const rawFileField = typeof src.fileField === 'string' ? src.fileField.replace(CONTROL_CHARS, '').trim().slice(0, 64) : ''
  const fileField = rawFileField || CUSTOM_UPLOAD_DEFAULTS.fileField
  const headers = cleanPairList(src.headers)
  const formFields = cleanPairList(src.formFields)
  const jsonTemplate = typeof src.jsonTemplate === 'string'
    ? src.jsonTemplate.replace(/\0/g, '').slice(0, 8192)
    : CUSTOM_UPLOAD_DEFAULTS.jsonTemplate
  const responseMode = isCustomUploadResponseMode(src.responseMode) ? src.responseMode : CUSTOM_UPLOAD_DEFAULTS.responseMode
  const responsePath = typeof src.responsePath === 'string'
    ? src.responsePath.replace(CONTROL_CHARS, '').trim().slice(0, 256)
    : CUSTOM_UPLOAD_DEFAULTS.responsePath
  const urlTemplate = typeof src.urlTemplate === 'string'
    ? src.urlTemplate.replace(CONTROL_CHARS, '').trim().slice(0, 2048)
    : ''
  const urlPrefix = typeof src.urlPrefix === 'string'
    ? src.urlPrefix.replace(CONTROL_CHARS, '').trim().slice(0, 1024)
    : ''
  return {
    preset, url, method, bodyMode, fileField, headers, formFields, jsonTemplate,
    responseMode, responsePath, urlTemplate, urlPrefix,
  }
}

export function redactSensitiveUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  // Strip any inline userinfo (`https://user:pass@host/...`) without mangling `{placeholder}` segments.
  let out = trimmed.replace(/^(https?:\/\/)[^/@?#\s]+@/i, '$1')
  const hashAt = out.indexOf('#')
  const hash = hashAt >= 0 ? out.slice(hashAt) : ''
  const beforeHash = hashAt >= 0 ? out.slice(0, hashAt) : out
  const qAt = beforeHash.indexOf('?')
  if (qAt < 0) return out
  const base = beforeHash.slice(0, qAt)
  const query = beforeHash.slice(qAt + 1)
  const parts = query.split('&').map(part => {
    if (!part) return part
    const eq = part.indexOf('=')
    const rawKey = eq >= 0 ? part.slice(0, eq) : part
    let decoded = rawKey
    try { decoded = decodeURIComponent(rawKey) } catch { /* Keep raw key. */ }
    if (!isSensitiveField(decoded)) return part
    return eq >= 0 ? `${rawKey}=` : rawKey
  })
  return `${base}?${parts.join('&')}${hash}`
}

function sanitizeSecretPairs(pairs: CustomUploadPair[], migrateSecrets: boolean): CustomUploadPair[] {
  return pairs.map(pair => {
    if (isSecretSlotRef(pair.value)) {
      return migrateSecrets ? { key: pair.key, value: pair.value } : { key: pair.key, value: '' }
    }
    if (!isSensitiveField(pair.key)) return { key: pair.key, value: pair.value }
    if (isUnsetSensitiveValue(pair.key, pair.value)) return { key: pair.key, value: '' }
    return migrateSecrets ? { key: pair.key, value: stageSecret(pair.value) } : { key: pair.key, value: pair.value }
  })
}

export function hasLegacyUploadMigration(saved: Record<string, unknown>): boolean {
  if (isLegacyPicGoUploader(saved.imageUploader)) return true
  const custom = saved.customUpload
  if (!custom || typeof custom !== 'object' || Array.isArray(custom)) return false
  const rec = custom as Record<string, unknown>
  for (const list of [rec.headers, rec.formFields]) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const pair = item as Record<string, unknown>
      const key = typeof pair.key === 'string' ? pair.key.trim() : ''
      const val = typeof pair.value === 'string' ? pair.value : ''
      if (key && isSensitiveField(key) && val && !isSecretSlotRef(val)) return true
    }
  }
  return false
}

// Redacts sensitive Custom HTTP credentials (sensitive headers, form fields, opaque slot refs, URL query params & userinfo)
// before writing portable preferences backups.
export function redactUploadSecrets(config: CustomUploadConfig): CustomUploadConfig {
  const clean = cleanCustomUploadConfig(config)
  const scrub = (p: CustomUploadPair): CustomUploadPair =>
    isSensitiveField(p.key) || isSecretSlotRef(p.value) ? { key: p.key, value: '' } : { ...p }
  return {
    ...clean,
    url: redactSensitiveUrl(clean.url),
    headers: clean.headers.map(scrub),
    formFields: clean.formFields.map(scrub),
  }
}

export function sanitizeUploadPrefs<T extends ImageUploadPrefs>(
  p: T,
  options: { migrateSecrets?: boolean } = {},
): T {
  const migrateSecrets = options.migrateSecrets ?? true
  const rawUploader = (p as { imageUploader: unknown }).imageUploader
  const migratedFromPicGo = isLegacyPicGoUploader(rawUploader)
  p.imageUploader = migratedFromPicGo ? 'custom' : isImageUploader(rawUploader) ? rawUploader : 'none'
  p.imageAutoUpload = typeof p.imageAutoUpload === 'boolean' ? p.imageAutoUpload : false
  p.pailBucket = cleanPailBucket(p.pailBucket)
  p.pailPrefix = cleanPailPrefix(p.pailPrefix)
  p.pailAccount = cleanPailAccount(p.pailAccount)
  p.pailUrlKind = isPailUrlKind(p.pailUrlKind) ? p.pailUrlKind : ''
  p.pailConflict = isPailConflict(p.pailConflict) ? p.pailConflict : ''
  let custom = cleanCustomUploadConfig(p.customUpload)
  if (migratedFromPicGo && !(custom.preset === 'picgo-server' && custom.url)) {
    const picgoPreset = UPLOAD_HTTP_PRESETS.find(item => item.id === 'picgo-server')!
    custom = cloneCustomUploadConfig(picgoPreset.config)
  }
  p.customUpload = {
    ...custom,
    headers: sanitizeSecretPairs(custom.headers, migrateSecrets),
    formFields: sanitizeSecretPairs(custom.formFields, migrateSecrets),
  }
  return p
}

export const uploadConfigOf = (p: ImageUploadPrefs): ImageUploadConfig => ({
  provider: p.imageUploader,
  autoUpload: p.imageAutoUpload,
  pailBucket: p.pailBucket,
  pailPrefix: p.pailPrefix,
  pailAccount: p.pailAccount,
  pailUrlKind: p.pailUrlKind,
  pailConflict: p.pailConflict,
  customUpload: cloneCustomUploadConfig(p.customUpload),
})

type TemplateVars = {
  filename: string
  name: string
  ext: string
  uuid: string
  year: string
  month: string
  day: string
  timestamp: string
  mime: string
  path: string
  response: string
  base64?: () => string
}

const SAMPLE_VARS: TemplateVars = {
  filename: 'probe.png',
  name: 'probe',
  ext: 'png',
  uuid: '00000000-0000-4000-8000-000000000000',
  year: '2026',
  month: '01',
  day: '01',
  timestamp: '1700000000000',
  mime: 'image/png',
  path: '/tmp/probe.png',
  response: 'probe.png',
  base64: () => 'AAAA',
}

function renderUrlTemplate(template: string, vars: TemplateVars, includeResponse = false): string {
  const re = includeResponse ? TEMPLATE_PLACEHOLDER_RE : URL_PLACEHOLDER_RE
  return template.replace(re, (_, key: string) => {
    if (key === 'filename') return encodeURIComponent(vars.filename)
    if (key === 'name') return encodeURIComponent(vars.name)
    if (key === 'response') return vars.response
    return vars[key as keyof Omit<TemplateVars, 'base64'>]
  })
}

function renderPlainTemplate(template: string, vars: TemplateVars): string {
  return template.replace(URL_PLACEHOLDER_RE, (_, key: string) =>
    vars[key as keyof Omit<TemplateVars, 'base64'>])
}

export function renderJsonTemplate(template: string, vars: TemplateVars): string {
  let cachedBase64: string | undefined
  const getBase64 = () => cachedBase64 ??= vars.base64 ? vars.base64() : ''
  const rendered = template.replace(JSON_PLACEHOLDER_RE, (_, key: string) => {
    let raw: string
    if (key === 'base64') raw = getBase64()
    else if (key === 'dataUrl') raw = `data:${vars.mime};base64,${getBase64()}`
    else raw = vars[key as keyof Omit<TemplateVars, 'base64'>]
    return JSON.stringify(raw).slice(1, -1)
  })
  // Validate rendered output is valid JSON so broken templates fail fast before hitting the network.
  JSON.parse(rendered)
  return rendered
}

export function validateCustomUploadConfig(
  raw: CustomUploadConfig | undefined,
  say = (_zh: string, en: string) => en,
): string {
  const cfg = cleanCustomUploadConfig(raw)
  if (!cfg.url) {
    return say('请先填写自定义上传接口地址（http:// 或 https://）', 'Enter a custom upload endpoint URL (http:// or https://)')
  }
  const sampleUrl = renderUrlTemplate(cfg.url, SAMPLE_VARS, false)
  if (!validateImageUrl(sampleUrl)) {
    return say('接口地址必须是有效的 http:// 或 https:// URL', 'Endpoint URL must be a valid http:// or https:// URL')
  }
  if (!isCustomUploadMethod(cfg.method)) {
    return say('仅支持 POST 或 PUT 请求方法', 'Only POST and PUT methods are supported')
  }
  for (const header of cfg.headers) {
    if (header.key && !HEADER_NAME_RE.test(header.key)) {
      return say(`请求头名称「${header.key}」包含非法字符`, `Header name “${header.key}” contains invalid characters`)
    }
  }
  if (cfg.bodyMode === 'json') {
    if (!cfg.jsonTemplate.trim()) {
      return say('请填写 JSON 请求体模板', 'Enter a JSON body template')
    }
    try {
      renderJsonTemplate(cfg.jsonTemplate, SAMPLE_VARS)
    } catch {
      return say('JSON 请求体模板格式无效，请检查引号与括号', 'JSON body template is not valid JSON')
    }
  }
  if (cfg.urlPrefix) {
    if (!validateImageUrl(cfg.urlPrefix.replace(/\/+$/, '') + '/probe.png')) {
      return say('URL 前缀必须是有效的 http:// 或 https:// 地址', 'URL prefix must be a valid http:// or https:// URL')
    }
  }
  if (cfg.responseMode === 'json' && !cfg.responsePath.trim()) {
    return say('请填写用于提取图片链接的 JSON 路径', 'Enter a JSON response path to extract the image URL')
  }
  if (cfg.responseMode === 'template') {
    if (!cfg.urlTemplate.trim()) {
      return say('请填写返回链接的 URL 模板', 'Enter a URL template for the uploaded image link')
    }
    const sampleOut = applyUrlPrefix(renderUrlTemplate(cfg.urlTemplate, SAMPLE_VARS, true), cfg.urlPrefix)
    if (!validateImageUrl(sampleOut)) {
      return say('URL 模板生成的地址必须是有效的 http:// 或 https:// 链接', 'URL template must produce a valid http:// or https:// URL')
    }
  }
  return ''
}

export function validateUploadConfig(config: ImageUploadConfig, say = (_zh: string, en: string) => en): string {
  if (config.provider === 'none') return say('未启用图片上传工具', 'Image uploader is turned off')
  if (config.provider === 'custom') return validateCustomUploadConfig(config.customUpload, say)
  if (config.provider === 'pail' && !isValidPailBucket(config.pailBucket)) {
    return say('请先在偏好设置中填写有效的 Pail 存储桶名称', 'Enter a valid Pail bucket name in Preferences first')
  }
  return ''
}

export const candidatesForUploader = (tool: UploadCli, os = process.platform): string[] =>
  os === 'macos' ? [tool, `/opt/homebrew/bin/${tool}`, `/usr/local/bin/${tool}`] : [tool]

const cancelledError = () => Object.assign(Error('Upload cancelled.'), { code: 'ERR_CANCELLED' })
export const isUploadCancelled = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === 'ERR_CANCELLED'

const stripAnsi = (text: string) => text.replace(ANSI_ESCAPE, '')
const firstLine = (text: string, limit = 160) => {
  const line = stripAnsi(text).split(/\r?\n/).map(s => s.trim()).find(Boolean) ?? ''
  return line.length > limit ? line.slice(0, limit - 1) + '…' : line
}

const probeRunOptions = (): UploadRunOptions => {
  if (process.dataDir) return { timeoutMs: PROBE_TIMEOUT }
  if (process.cacheDir) return { cwd: process.cacheDir, timeoutMs: PROBE_TIMEOUT }
  try { return { cwd: homedir(), timeoutMs: PROBE_TIMEOUT } } catch { return { timeoutMs: PROBE_TIMEOUT } }
}

const defaultRunner: UploadRunner = (command, args, options) => {
  if (options?.signal?.aborted) return Promise.reject(cancelledError())
  const runOpts = { cwd: options?.cwd, timeoutMs: options?.timeoutMs ?? DEFAULT_UPLOAD_TIMEOUT }
  if (!options?.signal || typeof process.spawn !== 'function') {
    return process.run(command, args, runOpts)
  }
  return new Promise((resolve, reject) => {
    const signal = options.signal!
    let settled = false, stdout = '', stderr = ''
    let child: ReturnType<typeof process.spawn>
    try {
      child = process.spawn(command, args, runOpts)
    } catch (e) {
      reject(e)
      return
    }
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      try { child.dispose() } catch { /* Already disposed. */ }
      fn()
    }
    const onAbort = () => {
      try { child.kill() } catch { /* Already exited. */ }
      finish(() => reject(cancelledError()))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    child.on('stdout', chunk => { stdout += chunk })
    child.on('stderr', chunk => { stderr += chunk })
    child.on('exit', res => {
      if (res.errorCode) {
        finish(() => reject(Object.assign(Error(res.error ?? res.errorCode ?? 'Command failed'), { code: res.errorCode })))
      } else {
        finish(() => resolve({ code: res.code, signal: res.signal, stdout, stderr }))
      }
    })
  })
}

async function runWithAbort(runner: UploadRunner, command: string, args: string[], options?: UploadRunOptions) {
  const signal = options?.signal
  if (signal?.aborted) throw cancelledError()
  if (!signal) return runner(command, args, options)
  let onAbort: (() => void) | undefined
  const aborting = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(cancelledError())
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([runner(command, args, options), aborting])
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}

const probeCache = new Map<UploadCli, UploadProbe>()
export function clearUploadProbeCache(tool?: UploadCli) {
  if (tool) probeCache.delete(tool); else probeCache.clear()
}

export const probeArgsForUploader = (_tool: UploadCli): string[] => ['version']

export async function probeUploader(
  tool: UploadCli,
  runner: UploadRunner = defaultRunner,
  os = process.platform,
  fresh = false,
): Promise<UploadProbe> {
  if (!fresh && runner === defaultRunner && probeCache.get(tool)?.ok) return probeCache.get(tool)!
  let denied = false, lastError = ''
  const runOpts = probeRunOptions(), probeArgs = probeArgsForUploader(tool)
  for (const command of candidatesForUploader(tool, os)) {
    try {
      const res = await runner(command, probeArgs, runOpts)
      if (res.code === 0) {
        const result: UploadProbe = { tool, ok: true, command, version: firstLine(res.stdout || res.stderr, 80) || tool }
        if (runner === defaultRunner) probeCache.set(tool, result)
        return result
      }
      lastError = firstLine(res.stderr || res.stdout, 120) || `exit ${res.code ?? ''}`
    } catch (e) {
      const code = (e as { code?: string } | null)?.code
      if (code === 'ENOENT') continue
      if (code === 'ERR_ACCESS_DENIED') { denied = true; continue }
      lastError = firstLine(String((e as { message?: unknown } | null)?.message ?? e ?? ''), 120)
    }
  }
  const result: UploadProbe = denied ? { tool, ok: false, reason: 'denied' } :
    lastError ? { tool, ok: false, reason: 'error', message: lastError } : { tool, ok: false, reason: 'missing' }
  if (runner === defaultRunner) probeCache.set(tool, result)
  return result
}

export async function testUploader(
  config: ImageUploadConfig,
  runner: UploadRunner = defaultRunner,
  os = process.platform,
  say = (_zh: string, en: string) => en,
  fetcher?: UploadFetcher,
  tempBase?: string | null,
): Promise<{ ok: boolean; probe?: UploadProbe; url?: string; message: string }> {
  if (config.provider === 'none') {
    return { ok: false, message: say('请先选择上传方式', 'Select an uploader first') }
  }
  if (config.provider === 'custom') {
    const configError = validateUploadConfig(config, say)
    if (configError) return { ok: false, message: configError }
    try {
      const url = await uploadImage(
        { name: 'typedown-test.png', data: PROBE_PNG },
        { ...config, autoUpload: true },
        { fetcher, tempBase, timeoutMs: TEST_UPLOAD_TIMEOUT, t: say },
      )
      return { ok: true, url, message: say(`测试上传成功：${url}`, `Test upload succeeded: ${url}`) }
    } catch (e) {
      const detail = firstLine(String((e as { message?: unknown } | null)?.message ?? e ?? ''), 160)
      return { ok: false, message: detail || say('测试上传失败', 'Test upload failed') }
    }
  }
  const label = UPLOAD_TOOLS[config.provider].label
  const probe = await probeUploader(config.provider, runner, os, true)
  if (!probe.ok) {
    const message = probe.reason === 'denied'
      ? say(`未获得运行 ${label} 的权限`, `Not permitted to run ${label}`)
      : probe.reason === 'error'
        ? (probe.message || say(`${label} 检测失败`, `${label} check failed`))
        : say(`未在系统 PATH 中找到 ${label}`, `${label} was not found in PATH`)
    return { ok: false, probe, message }
  }
  const configError = validateUploadConfig(config, say)
  if (configError) return { ok: false, probe, message: configError }
  return { ok: true, probe, message: say(`${label} 可用（${probe.version}）`, `${label} ready (${probe.version})`) }
}

// Validates that an uploader returned a safe, well-formed `http://` or `https://` image URL.
// Parentheses are percent-encoded so Markdown `![](url)` links remain intact in both rich and source views.
export function validateImageUrl(raw: string): string | null {
  if (typeof raw !== 'string') return null
  let candidate = stripAnsi(raw).trim()
  if ((candidate.startsWith('<') && candidate.endsWith('>')) ||
      (candidate.startsWith('"') && candidate.endsWith('"')) ||
      (candidate.startsWith("'") && candidate.endsWith("'"))) {
    candidate = candidate.slice(1, -1).trim()
  }
  if (!candidate || candidate.length > 4096 || /[\s\0-\x1f\x7f<>]/.test(candidate)) return null
  try {
    const parsed = new URL(candidate)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) return null
    return candidate.replace(/[()]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase())
  } catch {
    return null
  }
}

export function applyUrlPrefix(raw: string, prefix: string): string {
  const candidate = raw.trim()
  const base = prefix.trim()
  if (!candidate || !base || /^https?:\/\//i.test(candidate)) return candidate
  return `${base.replace(/\/+$/, '')}/${candidate.replace(/^\/+/, '')}`
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function parseJsonPathTokens(pathExpr: string): (string | number)[] | null {
  const trimmed = pathExpr.trim()
  if (!trimmed) return null
  const tokens: (string | number)[] = []
  let i = 0
  while (i < trimmed.length) {
    if (trimmed[i] === '.') {
      i++
      if (i >= trimmed.length) return null
      continue
    }
    if (trimmed[i] === '[') {
      i++
      if (i >= trimmed.length) return null
      const quote = trimmed[i]
      if (quote === '"' || quote === "'") {
        i++
        let key = ''
        while (i < trimmed.length && trimmed[i] !== quote) {
          if (trimmed[i] === '\\' && i + 1 < trimmed.length) i++
          key += trimmed[i++]
        }
        if (i >= trimmed.length || trimmed[i] !== quote || trimmed[i + 1] !== ']') return null
        i += 2
        if (FORBIDDEN_KEYS.has(key)) return null
        tokens.push(key)
      } else {
        const end = trimmed.indexOf(']', i)
        if (end < 0) return null
        const rawIdx = trimmed.slice(i, end).trim()
        if (!/^\d+$/.test(rawIdx)) return null
        tokens.push(Number(rawIdx))
        i = end + 1
      }
      continue
    }
    const start = i
    while (i < trimmed.length && trimmed[i] !== '.' && trimmed[i] !== '[') i++
    const key = trimmed.slice(start, i).trim()
    if (!key || FORBIDDEN_KEYS.has(key)) return null
    tokens.push(key)
  }
  return tokens.length ? tokens : null
}

// Extracts a string from parsed JSON using dot + bracket array paths and `||` fallback chains
// (e.g. `data.links.url`, `result[0]`, `data.url || images`).
export function extractJsonPath(data: unknown, expression: string): string | null {
  if (!expression.trim()) return null
  for (const branch of expression.split('||')) {
    const tokens = parseJsonPathTokens(branch)
    if (!tokens) continue
    let current: unknown = data
    for (const token of tokens) {
      if (current == null) { current = undefined; break }
      if (typeof token === 'number') {
        if (!Array.isArray(current) || token < 0 || token >= current.length) { current = undefined; break }
        current = current[token]
      } else {
        if (typeof current !== 'object' || Array.isArray(current) || !Object.prototype.hasOwnProperty.call(current, token)) {
          current = undefined; break
        }
        current = (current as Record<string, unknown>)[token]
      }
    }
    if (typeof current === 'string' && current.trim()) return current.trim()
  }
  return null
}

function extractTextCandidate(bodyText: string, hasPrefix: boolean): string | null {
  const trimmed = stripAnsi(bodyText).trim()
  if (!trimmed) return null
  const direct = validateImageUrl(trimmed)
  if (direct) return direct
  const match = /https?:\/\/[^\s"'<>)]+/i.exec(trimmed)
  if (match) {
    const cleaned = match[0].replace(/[),.;'"]+$/, '')
    const valid = validateImageUrl(cleaned)
    if (valid) return valid
  }
  if (hasPrefix && !/[\r\n\s]/.test(trimmed)) return trimmed
  return null
}

export function extractCustomHttpUrl(
  bodyText: string,
  config: CustomUploadConfig,
  vars: Omit<TemplateVars, 'response' | 'base64'>,
  say = (_zh: string, en: string) => en,
): string {
  let raw: string | null = null
  if (config.responseMode === 'json') {
    let parsed: unknown
    try {
      parsed = JSON.parse(bodyText)
    } catch {
      throw Error(say('上传接口未返回有效的 JSON 响应', 'Upload endpoint did not return valid JSON'))
    }
    raw = extractJsonPath(parsed, config.responsePath)
    if (!raw) {
      throw Error(say(`响应 JSON 中未找到路径「${config.responsePath}」`,
        `JSON path “${config.responsePath}” was not found in the response`))
    }
  } else if (config.responseMode === 'text') {
    raw = extractTextCandidate(bodyText, !!config.urlPrefix)
  } else {
    raw = renderUrlTemplate(config.urlTemplate, { ...vars, response: bodyText.trim() }, true)
  }
  const prefixed = raw ? applyUrlPrefix(raw, config.urlPrefix) : ''
  const valid = validateImageUrl(prefixed)
  if (!valid) {
    throw Error(say('上传接口未返回有效的 http(s) 图片链接', 'Upload endpoint did not return a valid http(s) image URL'))
  }
  return valid
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
export function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0
    const n = (b0 << 16) | (b1 << 8) | b2
    out += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63]
    out += i + 1 < bytes.length ? B64_CHARS[(n >> 6) & 63] : '='
    out += i + 2 < bytes.length ? B64_CHARS[n & 63] : '='
  }
  return out
}

function makeUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  const hex = (len: number) => Array.from({ length: len }, () => Math.floor(Math.random() * 16).toString(16)).join('')
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex(3)}-${hex(12)}`
}

export function buildPailDest(bucket: string, prefix: string, fileName: string): string {
  const cleanB = cleanPailBucket(bucket), cleanP = cleanPailPrefix(prefix)
  const cleanName = fileName.replace(CONTROL_CHARS, '').replace(/[\\/]+/g, '-').trim() || 'image.png'
  return `s3://${cleanB}/${cleanP ? cleanP + '/' : ''}${cleanName}`
}

function readJsonRecords(raw: string): Record<string, unknown>[] {
  const clean = stripAnsi(raw).trim()
  if (!clean) return []
  const records: Record<string, unknown>[] = []
  const push = (value: unknown) => {
    if (Array.isArray(value)) { for (const item of value) push(item); return }
    if (value && typeof value === 'object') records.push(value as Record<string, unknown>)
  }
  try {
    push(JSON.parse(clean))
    return records
  } catch { /* Try line-delimited JSON (NDJSON). */ }
  for (const line of clean.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) continue
    try { push(JSON.parse(trimmed)) } catch { /* Ignore non-JSON log lines. */ }
  }
  return records
}

function unwrapObject(rec: Record<string, unknown>): Record<string, unknown>[] {
  const list = [rec]
  for (const nested of ['item', 'result', 'data', 'object']) {
    const val = rec[nested]
    if (val && typeof val === 'object' && !Array.isArray(val)) list.push(val as Record<string, unknown>)
  }
  return list
}

export function parsePailCpOutput(
  stdout: string,
  fallbackUri: string,
  bucket: string,
): { ok: true; destUri: string } | { ok: false; message: string } {
  const records = readJsonRecords(stdout)
  let destUri = fallbackUri
  for (const rec of records) {
    if (rec.type === 'error' || rec.error) {
      const err = rec.error as { message?: unknown } | string | undefined
      const msg = typeof rec.message === 'string' && rec.message.trim()
        ? rec.message.trim()
        : typeof err === 'string' && err.trim()
          ? err.trim()
          : typeof err === 'object' && err && typeof err.message === 'string' && err.message.trim()
            ? err.message.trim()
            : 'Pail upload failed'
      return { ok: false, message: msg }
    }
    for (const obj of unwrapObject(rec)) {
      for (const field of ['dest', 'destination', 'target', 'uri', 'to', 'dst', 'object']) {
        const val = obj[field]
        if (typeof val === 'string' && /^s3:\/\/[^\s\0-\x1f\x7f]+$/i.test(val.trim())) destUri = val.trim()
      }
      for (const field of ['key', 'remote_key', 'remoteKey', 'object_key', 'objectKey']) {
        const val = obj[field]
        const trimmed = typeof val === 'string' ? val.trim() : ''
        if (trimmed && !/[\s\0-\x1f\x7f]/.test(trimmed)) {
          const itemBucket = typeof obj.bucket === 'string' && obj.bucket.trim() ? cleanPailBucket(obj.bucket) : cleanPailBucket(bucket)
          if (itemBucket) destUri = `s3://${itemBucket}/${trimmed.replace(/^\/+/, '')}`
        }
      }
    }
  }
  return { ok: true, destUri }
}

export function parsePailUrlOutput(stdout: string): string | null {
  const records = readJsonRecords(stdout)
  for (const rec of records) {
    for (const obj of unwrapObject(rec)) {
      for (const field of ['url', 'cdn_url', 'cdnUrl', 'public_url', 'publicUrl', 'href']) {
        const val = obj[field]
        if (typeof val === 'string') {
          const valid = validateImageUrl(val)
          if (valid) return valid
        }
      }
    }
  }
  const lines = stripAnsi(stdout).split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const valid = validateImageUrl(lines[i])
    if (valid) return valid
  }
  return null
}

const stampOf = (when = new Date()) =>
  `${when.getFullYear()}${String(when.getMonth() + 1).padStart(2, '0')}${String(when.getDate()).padStart(2, '0')}-` +
  `${String(when.getHours()).padStart(2, '0')}${String(when.getMinutes()).padStart(2, '0')}${String(when.getSeconds()).padStart(2, '0')}`

function cleanFileName(rawName: string, kind: string): string {
  const stem = basename(rawName).replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '').slice(0, 48)
  return (stem || `image-${stampOf()}`) + kind
}

type PreparedImage = {
  filePath: string
  remoteName: string
  stem: string
  ext: string
  mime: string
  bytes: Uint8Array
  cleanup: () => Promise<void>
}

async function prepareImageFile(
  picture: UploadPicture,
  needTempFile: boolean,
  tempBase?: string | null,
  docDir?: string,
): Promise<PreparedImage> {
  if (typeof picture.data === 'string') {
    const filePath = picture.data
    if (!local(filePath)) throw Object.assign(Error('Select a local file.'), { code: 'EINVAL' })
    const info = await lstat(filePath)
    if (!info.isFile() || info.size > MAX_IMAGE_BYTES) {
      throw Object.assign(Error(info.isFile() ? 'Picture exceeds 48 MiB.' : 'Expected a file up to 48 MiB.'),
        { code: info.isFile() ? 'ERR_OUT_OF_RANGE' : 'EINVAL' })
    }
    const bytes = new Uint8Array(await readFile(filePath))
    const kind = storedPictureKind(bytes, filePath)
    if (!kind) throw Object.assign(Error(PICTURE_KIND_ERROR), { code: 'EINVAL' })
    const remoteName = cleanFileName(filePath, kind)
    return {
      filePath,
      remoteName,
      stem: remoteName.slice(0, remoteName.length - kind.length),
      ext: kind.slice(1),
      mime: MIME_BY_EXT[kind] ?? 'application/octet-stream',
      bytes,
      cleanup: async () => {},
    }
  }
  const bytes = picture.data
  if (bytes.length > MAX_IMAGE_BYTES) throw Object.assign(Error('Picture exceeds 48 MiB.'), { code: 'ERR_OUT_OF_RANGE' })
  const kind = storedPictureKind(bytes, picture.name)
  if (!kind) throw Object.assign(Error(PICTURE_KIND_ERROR), { code: 'EINVAL' })
  const remoteName = cleanFileName(picture.name, kind)
  const stem = remoteName.slice(0, remoteName.length - kind.length)
  const ext = kind.slice(1)
  const mime = MIME_BY_EXT[kind] ?? 'application/octet-stream'
  if (!needTempFile) {
    return { filePath: '', remoteName, stem, ext, mime, bytes, cleanup: async () => {} }
  }
  if (bytes.length > PICTURE_BOUNDS.write) {
    throw Object.assign(Error('Clipboard picture exceeds 8 MiB local write limit.'), { code: 'ERR_OUT_OF_RANGE' })
  }
  const base = tempBase ?? process.dataDir ?? process.cacheDir ?? docDir ?? ''
  if (!base) throw Object.assign(Error('No temporary folder is available for image upload.'), { code: 'ERR_UNAVAILABLE' })
  const runDir = join(base, 'temp-upload', uniqueId())
  const filePath = join(runDir, remoteName)
  await mkdir(runDir, { recursive: true, mode: 0o700 })
  await writeFile(filePath, bytes)
  return {
    filePath,
    remoteName,
    stem,
    ext,
    mime,
    bytes,
    cleanup: async () => {
      await unlink(filePath).catch(() => {})
      await rmdir(runDir).catch(() => {})
    },
  }
}

function parseCliError(stderr: string, stdout: string, fallback: string): string {
  const records = readJsonRecords(stderr || stdout)
  for (const rec of records) {
    const err = rec.error as { message?: unknown } | string | undefined
    if (typeof err === 'object' && err && typeof err.message === 'string' && err.message.trim()) return err.message.trim()
    if (typeof err === 'string' && err.trim()) return err.trim()
    if (rec.type === 'error' && typeof rec.message === 'string' && rec.message.trim()) return rec.message.trim()
  }
  return firstLine(stderr || stdout, 160) || fallback
}

function parseHttpError(status: number, statusText: string, bodyText: string): string {
  const records = readJsonRecords(bodyText)
  for (const rec of records) {
    for (const key of ['message', 'msg', 'error', 'detail']) {
      const val = rec[key]
      if (typeof val === 'string' && val.trim()) return `HTTP ${status}: ${firstLine(val, 140)}`
      if (val && typeof val === 'object' && typeof (val as { message?: unknown }).message === 'string') {
        const msg = ((val as { message: string }).message).trim()
        if (msg) return `HTTP ${status}: ${firstLine(msg, 140)}`
      }
    }
  }
  const line = firstLine(bodyText, 120)
  return line ? `HTTP ${status}: ${line}` : `HTTP ${status}${statusText ? ' ' + statusText : ''}`
}

function redactUploadLogText(raw: string, secrets: readonly string[]): string {
  let out = raw.replace(/https?:\/\/[^\s"'<>)]+/gi, url => redactSensitiveUrl(url))
  for (const secret of secrets) {
    const clean = secret.trim()
    if (!clean) continue
    out = out.split(clean).join('[REDACTED]')
    const bearerStripped = clean.replace(/^bearer\s+/i, '').trim()
    if (bearerStripped && bearerStripped !== clean) {
      out = out.split(bearerStripped).join('[REDACTED]')
    }
  }
  return out
}

async function uploadCustomHttp(
  prepared: PreparedImage,
  rawConfig: CustomUploadConfig | undefined,
  options: UploadImageOptions,
): Promise<string> {
  const say = options.t ?? ((_zh: string, en: string) => en)
  const custom = cleanCustomUploadConfig(rawConfig)
  const fetcher: UploadFetcher = options.fetcher ?? ((input, init) => fetch(input, init))
  const timeoutMs = options.timeoutMs ?? DEFAULT_UPLOAD_TIMEOUT
  const when = options.now ?? new Date()
  const vars: TemplateVars = {
    filename: prepared.remoteName,
    name: prepared.stem,
    ext: prepared.ext,
    uuid: (options.uuid ?? makeUuid)(),
    year: String(when.getFullYear()),
    month: String(when.getMonth() + 1).padStart(2, '0'),
    day: String(when.getDate()).padStart(2, '0'),
    timestamp: String(when.getTime()),
    mime: prepared.mime,
    path: prepared.filePath,
    response: '',
    base64: () => bytesToBase64(prepared.bytes),
  }

  const endpoint = renderUrlTemplate(custom.url, vars, false)
  if (!validateImageUrl(endpoint)) {
    throw Error(say('接口地址必须是有效的 http:// 或 https:// URL', 'Endpoint URL must be a valid http:// or https:// URL'))
  }

  const activeSecrets: string[] = []
  const headers: Record<string, string> = {}
  let hasContentType = false
  for (const h of custom.headers) {
    if (!h.key || !HEADER_NAME_RE.test(h.key)) continue
    const lower = h.key.toLowerCase()
    if (lower === 'content-type') {
      // Never set a manual Content-Type for multipart FormData (it must include the generated boundary).
      if (custom.bodyMode === 'multipart') continue
      hasContentType = true
    }
    let resolved = h.value
    if (isSecretSlotRef(h.value)) {
      const secret = await resolveSecret(h.value)
      if (secret === null) {
        throw Error(say(`未找到请求头「${h.key}」的已保存凭据，请在偏好设置中重新填写`,
          `Saved credential for header “${h.key}” was not found; replace it in Preferences → Images`))
      }
      resolved = secret
      activeSecrets.push(secret)
    } else if (isSensitiveField(h.key) && h.value) {
      activeSecrets.push(h.value)
    }
    headers[h.key] = resolved
  }

  let body: BodyInit
  const rawBuffer = prepared.bytes.buffer.slice(prepared.bytes.byteOffset, prepared.bytes.byteOffset + prepared.bytes.byteLength) as ArrayBuffer
  if (custom.bodyMode === 'multipart') {
    const form = new FormData()
    for (const field of custom.formFields) {
      if (!field.key) continue
      let resolved = field.value
      if (isSecretSlotRef(field.value)) {
        const secret = await resolveSecret(field.value)
        if (secret === null) {
          throw Error(say(`未找到表单字段「${field.key}」的已保存凭据，请在偏好设置中重新填写`,
            `Saved credential for field “${field.key}” was not found; replace it in Preferences → Images`))
        }
        resolved = secret
        activeSecrets.push(secret)
      } else if (isSensitiveField(field.key) && field.value) {
        activeSecrets.push(field.value)
      }
      form.append(field.key, renderPlainTemplate(resolved, vars))
    }
    form.append(custom.fileField || 'file', new Blob([rawBuffer], { type: prepared.mime }), prepared.remoteName)
    body = form
  } else if (custom.bodyMode === 'binary') {
    if (!hasContentType) headers['Content-Type'] = prepared.mime
    body = new Blob([rawBuffer], { type: prepared.mime })
  } else {
    if (!hasContentType) headers['Content-Type'] = 'application/json'
    try {
      body = renderJsonTemplate(custom.jsonTemplate, vars)
    } catch {
      throw Error(say('JSON 请求体模板格式无效', 'JSON body template is not valid JSON'))
    }
  }

  const controller = new AbortController()
  let timedOut = false
  const onCallerAbort = () => controller.abort()
  if (options.signal) {
    if (options.signal.aborted) throw cancelledError()
    options.signal.addEventListener('abort', onCallerAbort, { once: true })
  }
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)

  let onAbortRace: (() => void) | undefined
  const aborting = new Promise<never>((_resolve, reject) => {
    onAbortRace = () => reject(options.signal?.aborted
      ? cancelledError()
      : Object.assign(Error('Custom image upload timed out.'), { code: 'ETIMEDOUT' }))
    controller.signal.addEventListener('abort', onAbortRace, { once: true })
  })

  let res: Response
  try {
    res = await Promise.race([
      fetcher(endpoint, { method: custom.method, headers, body, signal: controller.signal }),
      aborting,
    ])
  } catch (e) {
    if (options.signal?.aborted || isUploadCancelled(e)) throw cancelledError()
    if (timedOut || (e as { code?: string } | null)?.code === 'ETIMEDOUT') {
      throw Object.assign(Error('Custom image upload timed out.'), { code: 'ETIMEDOUT' })
    }
    const rawDetail = String((e as { message?: unknown } | null)?.message ?? e ?? '')
    const scrubbedDetail = redactUploadLogText(rawDetail, activeSecrets)
    log('custom http upload network error', scrubbedDetail)
    const detail = firstLine(scrubbedDetail, 140)
    throw Error(say(`上传请求失败：${detail || '网络错误'}`, `Upload request failed: ${detail || 'network error'}`))
  } finally {
    clearTimeout(timer)
    if (onAbortRace) controller.signal.removeEventListener('abort', onAbortRace)
    if (options.signal) options.signal.removeEventListener('abort', onCallerAbort)
  }

  if (options.signal?.aborted) throw cancelledError()
  let bodyText = ''
  try {
    bodyText = (await res.text()).slice(0, MAX_RESPONSE_BYTES)
  } catch (e) {
    if (options.signal?.aborted) throw cancelledError()
    if (!res.ok) throw Error(`HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}`)
    throw e
  }

  if (!res.ok) {
    const scrubbedBody = redactUploadLogText(bodyText, activeSecrets)
    const detail = parseHttpError(res.status, res.statusText, scrubbedBody)
    log('custom http upload non-2xx', res.status, scrubbedBody.slice(0, 240))
    throw Error(say(`上传失败（${detail}）`, `Upload failed (${detail})`))
  }

  return extractCustomHttpUrl(bodyText, custom, vars, say)
}

export async function uploadImage(
  picture: UploadPicture,
  config: ImageUploadConfig,
  options: UploadImageOptions = {},
): Promise<string> {
  const say = options.t ?? ((_zh: string, en: string) => en)
  const runner = options.runner ?? defaultRunner
  const os = options.os ?? process.platform
  const timeoutMs = options.timeoutMs ?? DEFAULT_UPLOAD_TIMEOUT
  const signal = options.signal

  const customCfg = config.provider === 'custom' ? cleanCustomUploadConfig(config.customUpload) : undefined
  const needTempFile = config.provider !== 'custom' ||
    (customCfg!.bodyMode === 'json' && customCfg!.jsonTemplate.includes('{path}'))

  // Validate image bytes BEFORE checking CLI/network so non-image files still reject with EINVAL immediately.
  const prepared = await prepareImageFile(picture, needTempFile, options.tempBase, options.docDir)
  try {
    if (signal?.aborted) throw cancelledError()
    const invalid = validateUploadConfig(config, say)
    if (invalid) throw Error(invalid)

    if (config.provider === 'custom') {
      return await uploadCustomHttp(prepared, customCfg, options)
    }

    const tool = config.provider as UploadCli
    const label = UPLOAD_TOOLS[tool].label

    const found = await probeUploader(tool, runner, os, false)
    if (signal?.aborted) throw cancelledError()
    if (!found.ok) {
      if (found.reason === 'denied') throw Error(say(`未授权运行 ${label}`, `Not permitted to run ${label}`))
      throw Error(say(`未找到 ${label}，请确认已安装并在系统 PATH 中`,
        `${label} was not found. Install it and make sure it is in your PATH.`))
    }

    const runOpts: UploadRunOptions = { timeoutMs, signal, ...options.docDir ? { cwd: options.docDir } : {} }
    const bucket = cleanPailBucket(config.pailBucket)
    const prefix = cleanPailPrefix(config.pailPrefix)
    const account = cleanPailAccount(config.pailAccount)
    const urlKind = isPailUrlKind(config.pailUrlKind) ? config.pailUrlKind : ''
    const conflict = isPailConflict(config.pailConflict) ? config.pailConflict : ''
    const destUri = buildPailDest(bucket, prefix, prepared.remoteName)

    const cpArgs: string[] = ['cp', '--json', '--quiet']
    if (account) cpArgs.push('--account', account)
    if (conflict) cpArgs.push('--conflict', conflict)
    cpArgs.push(prepared.filePath, destUri)

    const cpRes = await runWithAbort(runner, found.command, cpArgs, runOpts)
    if (cpRes.code !== 0) {
      log('pail cp failed', cpRes.code, cpRes.signal, cpRes.stderr || cpRes.stdout)
      const detail = parseCliError(cpRes.stderr, cpRes.stdout, `exit ${cpRes.code ?? ''}`)
      throw Error(say(`Pail 上传失败：${detail}`, `Pail upload failed: ${detail}`))
    }
    const parsedCp = parsePailCpOutput(cpRes.stdout, destUri, bucket)
    if (!parsedCp.ok) {
      log('pail cp error payload', parsedCp.message)
      throw Error(say(`Pail 上传失败：${parsedCp.message}`, `Pail upload failed: ${parsedCp.message}`))
    }

    const urlArgs: string[] = ['url']
    if (account) urlArgs.push('--account', account)
    if (urlKind) urlArgs.push('--kind', urlKind)
    urlArgs.push(parsedCp.destUri)

    const urlRes = await runWithAbort(runner, found.command, urlArgs, runOpts)
    if (urlRes.code !== 0) {
      log('pail url failed', urlRes.code, urlRes.signal, urlRes.stderr || urlRes.stdout)
      const detail = parseCliError(urlRes.stderr, urlRes.stdout, `exit ${urlRes.code ?? ''}`)
      throw Error(say(`Pail 获取图片链接失败：${detail}`, `Pail URL lookup failed: ${detail}`))
    }
    const url = parsePailUrlOutput(urlRes.stdout)
    if (!url) {
      log('pail url invalid output', urlRes.stdout)
      throw Error(say('Pail 未返回有效的 http(s) 图片链接', 'Pail did not return a valid http(s) image URL'))
    }
    return url
  } catch (e) {
    if ((e as { code?: string } | null)?.code === 'ENOENT' && isUploadCli(config.provider)) {
      clearUploadProbeCache(config.provider)
    }
    throw e
  } finally {
    await prepared.cleanup()
  }
}
