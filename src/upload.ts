import { lstat, mkdir, readFile, rmdir, unlink, writeFile } from 'fs/promises'
import { homedir } from 'os'
import { join } from 'path'
import process from 'process'
import { basename, local, pictureKind, uniqueId } from './disk'
import { log } from './log'

// Local CLI image uploaders allowed by `nsh.json` (`capabilities.process.execute`).
// NSH executes exact binary names with argv arrays and no shell, keeping `capabilities.network.http` strictly GET-only.
export type ImageUploader = 'none' | 'pail' | 'picgo' | 'piclist'
export type UploadCli = Exclude<ImageUploader, 'none'>
export type PailUrlKind = '' | 'cdn' | 'public'
export type PailConflict = '' | 'skip' | 'overwrite' | 'rename' | 'newer' | 'different_size'

export type ImageUploadPrefs = {
  imageUploader: ImageUploader
  imageAutoUpload: boolean
  pailBucket: string
  pailPrefix: string
  pailAccount: string
  pailUrlKind: PailUrlKind
  pailConflict: PailConflict
}

export type ImageUploadConfig = {
  provider: ImageUploader
  autoUpload: boolean
  pailBucket: string
  pailPrefix: string
  pailAccount: string
  pailUrlKind: PailUrlKind
  pailConflict: PailConflict
}

export type UploadProbe =
  | { tool: UploadCli; ok: true; command: string; version: string }
  | { tool: UploadCli; ok: false; reason: 'missing' | 'denied' | 'error'; message?: string }

export type UploadRunOptions = { cwd?: string; timeoutMs?: number; signal?: AbortSignal }
export type UploadRunner = (command: string, args: string[], options?: UploadRunOptions) =>
  Promise<{ code?: number | null; signal?: string | null; stdout: string; stderr: string }>

export type UploadPicture = { name: string; data: Uint8Array | string }
export type UploadImageOptions = {
  runner?: UploadRunner
  os?: string
  tempBase?: string | null
  docDir?: string
  timeoutMs?: number
  signal?: AbortSignal
  t?: (zh: string, en: string) => string
}

export const UPLOAD_EXECUTE = [
  'pail', 'picgo', 'piclist',
  '/opt/homebrew/bin/pail', '/usr/local/bin/pail',
  '/opt/homebrew/bin/picgo', '/usr/local/bin/picgo',
  '/opt/homebrew/bin/piclist', '/usr/local/bin/piclist',
] as const

export const UPLOAD_TOOLS: Record<UploadCli, { label: string }> = {
  pail: { label: 'Pail' },
  picgo: { label: 'PicGo' },
  piclist: { label: 'PicList' },
}

export const IMAGE_UPLOAD_DEFAULTS: ImageUploadPrefs = {
  imageUploader: 'none',
  imageAutoUpload: false,
  pailBucket: '',
  pailPrefix: '',
  pailAccount: '',
  pailUrlKind: '',
  pailConflict: '',
}

const MAX_IMAGE_BYTES = 8 << 20
const DEFAULT_UPLOAD_TIMEOUT = 30_000
const PROBE_TIMEOUT = 3_000
const ANSI_ESCAPE = /\x1b\[[0-9;?]*[a-zA-Z]/g
const CONTROL_CHARS = /[\0-\x1f\x7f]/g

export const isImageUploader = (v: unknown): v is ImageUploader =>
  v === 'none' || v === 'pail' || v === 'picgo' || v === 'piclist'
export const isUploadCli = (v: unknown): v is UploadCli =>
  v === 'pail' || v === 'picgo' || v === 'piclist'
export const isPailUrlKind = (v: unknown): v is PailUrlKind =>
  v === '' || v === 'cdn' || v === 'public'
export const isPailConflict = (v: unknown): v is PailConflict =>
  v === '' || v === 'skip' || v === 'overwrite' || v === 'rename' || v === 'newer' || v === 'different_size'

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
  return raw.replace(CONTROL_CHARS, '').trim().replace(/\s+/g, '').slice(0, 128)
}

export function sanitizeUploadPrefs<T extends ImageUploadPrefs>(p: T): T {
  p.imageUploader = isImageUploader(p.imageUploader) ? p.imageUploader : 'none'
  p.imageAutoUpload = typeof p.imageAutoUpload === 'boolean' ? p.imageAutoUpload : false
  p.pailBucket = cleanPailBucket(p.pailBucket)
  p.pailPrefix = cleanPailPrefix(p.pailPrefix)
  p.pailAccount = cleanPailAccount(p.pailAccount)
  p.pailUrlKind = isPailUrlKind(p.pailUrlKind) ? p.pailUrlKind : ''
  p.pailConflict = isPailConflict(p.pailConflict) ? p.pailConflict : ''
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
})

export function validateUploadConfig(config: ImageUploadConfig, say = (_zh: string, en: string) => en): string {
  if (!isUploadCli(config.provider)) return say('未启用图片上传工具', 'Image uploader is turned off')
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

export async function probeUploader(
  tool: UploadCli,
  runner: UploadRunner = defaultRunner,
  os = process.platform,
  fresh = false,
): Promise<UploadProbe> {
  if (!fresh && runner === defaultRunner && probeCache.get(tool)?.ok) return probeCache.get(tool)!
  let denied = false, lastError = ''
  const runOpts = probeRunOptions()
  for (const command of candidatesForUploader(tool, os)) {
    try {
      const res = await runner(command, ['--version'], runOpts)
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
): Promise<{ ok: boolean; probe?: UploadProbe; message: string }> {
  if (!isUploadCli(config.provider)) {
    return { ok: false, message: say('请先选择上传工具', 'Select an uploader first') }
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
): { ok: true; destUri: string; directUrl?: string } | { ok: false; message: string } {
  const records = readJsonRecords(stdout)
  let destUri = fallbackUri, directUrl: string | undefined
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
        if (typeof val === 'string' && /^s3:\/\/[^\s]+/i.test(val.trim())) destUri = val.trim()
      }
      for (const field of ['key', 'remote_key', 'remoteKey', 'object_key', 'objectKey']) {
        const val = obj[field]
        if (typeof val === 'string' && val.trim()) {
          const itemBucket = typeof obj.bucket === 'string' && obj.bucket.trim() ? cleanPailBucket(obj.bucket) : cleanPailBucket(bucket)
          if (itemBucket) destUri = `s3://${itemBucket}/${val.trim().replace(/^\/+/, '')}`
        }
      }
      for (const field of ['url', 'cdn_url', 'cdnUrl', 'public_url', 'publicUrl']) {
        const val = obj[field]
        const valid = typeof val === 'string' ? validateImageUrl(val) : null
        if (valid) directUrl = valid
      }
    }
  }
  return { ok: true, destUri, ...directUrl ? { directUrl } : {} }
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

function extractUrlFromLine(line: string): string | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  const direct = validateImageUrl(trimmed)
  if (direct) return direct
  // Support Markdown image syntax returned by some PicGo/PicList templates: `![alt](https://...)`
  const md = /^!\[[^\]]*\]\(([^)\s]+)\)$/.exec(trimmed)
  if (md) return validateImageUrl(md[1])
  // Support inline URL after a prefix such as `[PicGo SUCCESS]: https://...`
  const httpAt = trimmed.search(/https?:\/\//i)
  if (httpAt >= 0) {
    const token = trimmed.slice(httpAt).split(/\s+/)[0].replace(/[),.;'"]+$/, '')
    return validateImageUrl(token)
  }
  return null
}

export function parsePicGoOutput(stdout: string): string | null {
  const clean = stripAnsi(stdout).trim()
  if (!clean) return null
  // 1. JSON formats (`[{"imgUrl":"https://..."}]`, `{"result":["https://..."]}`, etc.)
  const records = readJsonRecords(clean)
  for (let i = records.length - 1; i >= 0; i--) {
    const rec = records[i]
    for (const field of ['imgUrl', 'url', 'href']) {
      const val = rec[field]
      if (typeof val === 'string') {
        const valid = validateImageUrl(val)
        if (valid) return valid
      }
    }
    if (Array.isArray(rec.result)) {
      for (const entry of rec.result) {
        if (typeof entry === 'string') {
          const valid = validateImageUrl(entry)
          if (valid) return valid
        }
      }
    }
  }
  // 2. Human-readable PicGo / PicList stdout: prefer URL on or after the last `SUCCESS` marker.
  const lines = clean.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  let successIdx = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^\[(?:picgo|piclist)\s+success\]\s*:?/i.test(lines[i])) { successIdx = i; break }
  }
  if (successIdx >= 0) {
    const afterMarker = lines[successIdx].replace(/^\[(?:picgo|piclist)\s+success\]\s*:?\s*/i, '').trim()
    const inline = extractUrlFromLine(afterMarker)
    if (inline) return inline
    for (let i = successIdx + 1; i < lines.length; i++) {
      if (/^\[(?:picgo|piclist)\s+(?:error|warn|info)\]/i.test(lines[i])) break
      const found = extractUrlFromLine(lines[i])
      if (found) return found
    }
    return null
  }
  // 3. Bare URL or Markdown image line (skipping explicit error/warn/info log lines).
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^(?:\[(?:picgo|piclist)\s+(?:error|warn|info)\]|error\s*:)/i.test(lines[i])) continue
    const found = extractUrlFromLine(lines[i])
    if (found) return found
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

async function prepareImageFile(picture: UploadPicture, tempBase?: string | null, docDir?: string): Promise<{
  filePath: string
  remoteName: string
  cleanup: () => Promise<void>
}> {
  if (typeof picture.data === 'string') {
    const filePath = picture.data
    if (!local(filePath)) throw Object.assign(Error('Select a local file.'), { code: 'EINVAL' })
    const info = await lstat(filePath)
    if (!info.isFile() || info.size > MAX_IMAGE_BYTES) {
      throw Object.assign(Error('Expected a file up to 8 MiB.'), { code: info.isFile() ? 'ERR_OUT_OF_RANGE' : 'EINVAL' })
    }
    const bytes = await readFile(filePath)
    const kind = pictureKind(bytes)
    if (!kind) throw Object.assign(Error('Expected a PNG, JPEG, GIF or WebP image.'), { code: 'EINVAL' })
    return {
      filePath,
      remoteName: cleanFileName(filePath, kind),
      cleanup: async () => {},
    }
  }
  const bytes = picture.data
  if (bytes.length > MAX_IMAGE_BYTES) throw Object.assign(Error('File exceeds 8 MiB.'), { code: 'ERR_OUT_OF_RANGE' })
  const kind = pictureKind(bytes)
  if (!kind) throw Object.assign(Error('Expected a PNG, JPEG, GIF or WebP image.'), { code: 'EINVAL' })
  const base = tempBase ?? process.dataDir ?? process.cacheDir ?? docDir ?? ''
  if (!base) throw Object.assign(Error('No temporary folder is available for image upload.'), { code: 'ERR_UNAVAILABLE' })
  const runDir = join(base, 'temp-upload', uniqueId())
  const remoteName = cleanFileName(picture.name, kind)
  const filePath = join(runDir, remoteName)
  await mkdir(runDir, { recursive: true, mode: 0o700 })
  await writeFile(filePath, bytes)
  return {
    filePath,
    remoteName,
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

  // Validate image bytes BEFORE checking CLI so non-image files still reject with EINVAL immediately.
  const prepared = await prepareImageFile(picture, options.tempBase, options.docDir)
  try {
    if (signal?.aborted) throw cancelledError()
    const invalid = validateUploadConfig(config, say)
    if (invalid) throw Error(invalid)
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

    if (tool === 'pail') {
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
    }

    // PicGo / PicList CLI: `picgo u <file>` / `piclist u <file>`
    const res = await runWithAbort(runner, found.command, ['u', prepared.filePath], runOpts)
    if (res.code !== 0) {
      log(`${tool} upload failed`, res.code, res.signal, res.stderr || res.stdout)
      const detail = parseCliError(res.stderr, res.stdout, `exit ${res.code ?? ''}`)
      throw Error(say(`${label} 上传失败：${detail}`, `${label} upload failed: ${detail}`))
    }
    const url = parsePicGoOutput(res.stdout)
    if (!url) {
      log(`${tool} invalid output`, res.stdout)
      throw Error(say(`${label} 未返回有效的 http(s) 图片链接`, `${label} did not return a valid http(s) image URL`))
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
