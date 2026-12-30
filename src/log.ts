import { mkdir, readFile, readdir, unlink, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import process from 'process'
import { appInfo, locale } from 'nsh'
import { openPath, windowState } from 'nsh/desktop'
// A trail of what the app did, for finding a fault afterwards: off until Preferences turn it on, rotated daily under
// `${dataDir}/logs/typedown-YYYY-MM-DD.log` (on packaged Linux NSH 0.12.0+ writes its own `app.log` under
// `$XDG_STATE_HOME/<app id>/logs`), capped per day, pruned past 14 days, and sent nowhere. Document contents, user
// absolute paths, and API credentials are strictly redacted before writing.
export const LOG_DAY_LIMIT = 2 * 1024 * 1024
export const LOG_RETENTION_DAYS = 14
export const LOG_LINE_LIMIT = 4000
export type LogLevel = 'INFO' | 'WARN' | 'ERROR'

let clock: () => Date = () => new Date()
export function setLogClockForTest(next?: () => Date) { clock = next ?? (() => new Date()) }
const now = () => clock()
const pad2 = (n: number) => String(n).padStart(2, '0')
const pad3 = (n: number) => String(n).padStart(3, '0')
export const dayStamp = (d = now()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
const timeStamp = (d = now()) =>
  `${dayStamp(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${pad3(d.getMilliseconds())}`

export const logsDir = (base = process.dataDir) => base ? join(base, 'logs') : ''
export const logPath = (base = process.dataDir, d = now()) =>
  base ? join(base, 'logs', `typedown-${dayStamp(d)}.log`) : ''
export async function openLogsFolder(base = process.dataDir, open: (path: string) => Promise<void> = openPath) {
  const dir = logsDir(base)
  if (!dir) return
  await mkdir(dir, { recursive: true })
  await open(dir)
}

// The name of a file or folder, without the folders it lies in.
export const named = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? ''

const SECRET_KEY = String.raw`(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|` +
  String.raw`api[-_]?key|access[-_]?key(?:[-_]?id)?|secret[-_]?access[-_]?key|secret[-_]?key|client[-_]?secret|` +
  String.raw`private[-_]?key|webhook[-_]?secret|secret|password|passwd|pwd|access[-_]?token|refresh[-_]?token|` +
  String.raw`id[-_]?token|auth[-_]?token|session[-_]?token|token|credential|credentials|x-amz-security-token|` +
  String.raw`x-amz-signature|x-goog-signature)`
const CONTENT_KEY_RE = /^(?:source|markdown|content|body|draft|html|document|clipboard)$/i
const SECRET_KEY_RE = new RegExp(`^${SECRET_KEY}$`, 'i')
const JSON_SECRET_RE = new RegExp(`("${SECRET_KEY}"\\s*:\\s*)"(?:\\\\.|[^"\\\\])*"`, 'gi')
const KV_SECRET_RE = new RegExp(
  `\\b(${SECRET_KEY}\\s*[:=]\\s*)(?!\\[REDACTED\\]|(?:Bearer|Basic|Digest|AWS4-HMAC-SHA256)\\s+\\[REDACTED\\])(?:"[^"]*"|'[^']*'|[^\\s&?#;,)}\\]"'\`]+)`,
  'gi')
const CLI_SECRET_RE = /(--(?:token|api-key|apikey|secret|password|passwd|access-key|secret-key)\s+)(?!\[REDACTED\])(?:"[^"]*"|'[^']*'|[^\s]+)/gi
const AUTH_SCHEME_RE = /\b(Bearer|Basic|Digest|AWS4-HMAC-SHA256)\s+[A-Za-z0-9._~+/=-]+(?:\s+[A-Za-z0-9._~+,/=-]+)*/gi
const QUERY_SECRET_RE = new RegExp(
  `([?&](?:${SECRET_KEY}|key|sig|signature|x-amz-credential)=)[^&\\s"'\`#)]+`, 'gi')
const URL_USERINFO_RE = /\b(https?:\/\/)([^\s/@]+@)/gi
const TOKEN_PREFIX_RE = /\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|(?:sk|rk)-(?:live-|test-|proj-|ant-)?[A-Za-z0-9_-]{16,}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g

// Directory segments may contain single internal spaces (e.g. `Alice Smith`, `My Notes`, `Program Files (x86)`),
// but never end with whitespace right before `/` or `\`, so `note.md and /home/bob` never bridges across two paths.
const DIR_CHAR = String.raw`[^\s\\/"'\`<>|*?:]`
const LEAF_CHAR = String.raw`[^\s\\/"'\`<>|*?:()]`
const DIR_SEG = String.raw`${DIR_CHAR}+(?: ${DIR_CHAR}+){0,4}`
const LEAF_SEG = String.raw`(?:${LEAF_CHAR}+(?: ${LEAF_CHAR}+){0,4}\.[A-Za-z0-9]{1,10}(?::\d+(?::\d+)?)?|${LEAF_CHAR}+(?: ${LEAF_CHAR}+){0,4}(?=$|[\r\n),;:]|  )|${LEAF_CHAR}+(?::\d+(?::\d+)?)?)`

const QUOTED_FILE_URL_RE = /(['"`])file:\/\/(?:localhost)?([^'"`\r\n]+)\1/gi
const FILE_URL_RE = new RegExp(String.raw`\bfile:\/\/(?:localhost)?(?:\/${DIR_SEG})*\/${LEAF_SEG}`, 'gi')
const QUOTED_ABS_PATH_RE = /(['"`])((?:[A-Za-z]:[\\/]|\\\\[A-Za-z0-9_.-]+[\\/]|\/(?:Users|home|root|private|var|tmp|opt|mnt|Volumes|media|run|etc|usr|srv)\/)[^'"`\r\n]*)\1/g
const WIN_UNC_PATH_RE = new RegExp(String.raw`\\\\${DIR_SEG}[\\/](?:${DIR_SEG}[\\/])*${LEAF_SEG}[\\/]?`, 'g')
const WIN_DRIVE_PATH_RE = new RegExp(String.raw`\b[A-Za-z]:[\\/](?:${DIR_SEG}[\\/])*${LEAF_SEG}[\\/]?|\b[A-Za-z]:[\\/]`, 'g')
const UNIX_ROOTS = String.raw`(?:Users|home|root|private|var|tmp|opt|mnt|Volumes|media|run|etc|usr|srv)`
const UNIX_ABS_PATH_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9_.:/>-])\/(?:${UNIX_ROOTS}(?:\/${DIR_SEG})*\/${LEAF_SEG}|[A-Za-z0-9_.-]+(?:\/${DIR_SEG})*\/${LEAF_SEG})\/?`,
  'g')

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function safeLeaf(rawPath: string): string {
  const trimmed = rawPath.replace(/[\\/]+$/, '')
  const lineSuffix = /(:\d+(?::\d+)?)$/.exec(trimmed)?.[1] ?? ''
  const clean = lineSuffix ? trimmed.slice(0, -lineSuffix.length) : trimmed
  if (/^[A-Za-z]:$/.test(clean)) return '<path>'
  let decoded = clean
  try { if (decoded.includes('%')) decoded = decodeURIComponent(decoded) } catch { /* Keep raw leaf. */ }
  const leaf = named(decoded)
  return leaf ? `<path>/${leaf}${lineSuffix}` : '<path>'
}

type EnvRootRule = { variant: string; subPathRe: RegExp; bareRe: RegExp; tag: string }
let envCacheKey = ''
let envCacheRules: EnvRootRule[] = []

function getEnvRules(): EnvRootRule[] {
  const home = process.env?.HOME ?? '', userProfile = process.env?.USERPROFILE ?? ''
  const data = process.dataDir ?? '', cache = process.cacheDir ?? ''
  const key = `${data}\0${cache}\0${userProfile}\0${home}`
  if (key === envCacheKey) return envCacheRules
  envCacheKey = key
  const pairs: [string, string][] = [
    [data, '<dataDir>'],
    [cache, '<cacheDir>'],
    [userProfile, '<home>'],
    [home, '<home>'],
  ]
  const rules: EnvRootRule[] = []
  const seen = new Set<string>()
  for (const [rawDir, tag] of pairs) {
    const cleanRoot = rawDir.replace(/[\\/]+$/, '')
    if (cleanRoot.length <= 3) continue
    for (const variant of [cleanRoot, cleanRoot.replace(/\\/g, '/')]) {
      if (seen.has(variant)) continue
      seen.add(variant)
      rules.push({
        variant,
        subPathRe: new RegExp(`${escapeRegExp(variant)}(?:[\\\\/]${DIR_SEG})*[\\\\/](${LEAF_SEG})[\\\\/]?`, 'g'),
        bareRe: new RegExp(`${escapeRegExp(variant)}[\\\\/]?`, 'g'),
        tag,
      })
    }
  }
  rules.sort((a, b) => b.variant.length - a.variant.length)
  envCacheRules = rules
  return rules
}

// Redacts API credentials, auth tokens, query secrets, URL userinfo, and user absolute file paths (quoted or unquoted).
export function redactLog(input: string): string {
  if (!input) return ''
  let out = input
  if (out.includes('://')) out = out.replace(URL_USERINFO_RE, '$1[REDACTED]@')
  if (out.includes('?') || out.includes('&')) out = out.replace(QUERY_SECRET_RE, '$1[REDACTED]')
  if (out.includes('"') && out.includes(':')) out = out.replace(JSON_SECRET_RE, '$1"[REDACTED]"')
  if (out.includes(' ') || out.includes('\t')) out = out.replace(AUTH_SCHEME_RE, '$1 [REDACTED]')
  if (out.includes(':') || out.includes('=')) out = out.replace(KV_SECRET_RE, '$1[REDACTED]')
  if (out.includes('--')) out = out.replace(CLI_SECRET_RE, '$1[REDACTED]')
  if (out.includes('_') || out.includes('-') || out.includes('A') || out.includes('e'))
    out = out.replace(TOKEN_PREFIX_RE, '[REDACTED]')
  const hasSlash = out.includes('/') || out.includes('\\')
  if (!hasSlash) return out
  if (out.includes('://')) {
    if (out.includes("'") || out.includes('"') || out.includes('`'))
      out = out.replace(QUOTED_FILE_URL_RE, (_, q: string, p: string) => `${q}${safeLeaf(p)}${q}`)
    out = out.replace(FILE_URL_RE, m => safeLeaf(m.replace(/^file:\/\/(?:localhost)?/i, '')))
  }
  if (out.includes("'") || out.includes('"') || out.includes('`'))
    out = out.replace(QUOTED_ABS_PATH_RE, (_, q: string, p: string) => `${q}${safeLeaf(p)}${q}`)
  for (const rule of getEnvRules()) {
    if (!out.includes(rule.variant)) continue
    out = out.replace(rule.subPathRe, m => safeLeaf(m))
    if (out.includes(rule.variant)) out = out.replace(rule.bareRe, rule.tag)
  }
  if (out.includes('\\\\')) out = out.replace(WIN_UNC_PATH_RE, m => safeLeaf(m))
  if (out.includes(':') && (out.includes('\\') || out.includes('/')))
    out = out.replace(WIN_DRIVE_PATH_RE, m => safeLeaf(m))
  if (out.includes('/')) out = out.replace(UNIX_ABS_PATH_RE, m => safeLeaf(m))
  return out
}

function sanitizeValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof value === 'string') return redactLog(value)
  if (value instanceof Error) return redactLog(formatError(value))
  if (typeof value !== 'object') return redactLog(String(value))
  if (seen.has(value)) return '[Circular]'
  if (depth > 4) return '[Object]'
  seen.add(value)
  if (Array.isArray(value)) return value.slice(0, 32).map(item => sanitizeValue(item, depth + 1, seen))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY_RE.test(k)) out[k] = '[REDACTED]'
    else if (CONTENT_KEY_RE.test(k)) out[k] = '[REDACTED]'
    else out[k] = sanitizeValue(v, depth + 1, seen)
  }
  return out
}

function formatError(value: Error): string {
  return value.stack && value.stack.includes(value.message)
    ? value.stack
    : `${value.name}: ${value.message}\n${value.stack ?? ''}`.trim()
}

function said(value: unknown): string {
  if (value instanceof Error) return redactLog(formatError(value))
  if (typeof value === 'string') return redactLog(value)
  try { return redactLog(JSON.stringify(sanitizeValue(value)) ?? String(value)) } catch { return redactLog(String(value)) }
}

function utf8Bytes(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n++
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++ }
    else n += 3
  }
  return n
}

export function sessionHeader(): string {
  const info = appInfo()
  const version = info.version ?? '0.0.0', build = info.build ?? 0
  const platform = process.platform || 'unknown', arch = process.arch || 'unknown'
  let currentLocale = 'en'
  try { currentLocale = locale() || 'en' } catch { /* Headless fallback. */ }
  let scale = 1
  try {
    const factor = windowState()?.scaleFactor
    if (typeof factor === 'number' && Number.isFinite(factor) && factor > 0) scale = +factor.toFixed(2)
  } catch { /* No window open yet. */ }
  return `version=${version} build=${build} platform=${platform} arch=${arch} locale=${currentLocale} scaleFactor=${scale}`
}

export async function pruneLogs(base = process.dataDir, today = now()) {
  const dir = logsDir(base)
  if (!dir) return
  const entries = await readdir(dir).catch(() => [] as string[])
  const todayDay = Math.floor(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86_400_000)
  for (const name of entries) {
    const m = /^typedown-(\d{4})-(\d{2})-(\d{2})\.log$/.exec(name)
    if (!m) continue
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
    const utc = new Date(Date.UTC(y, mo - 1, d))
    if (utc.getUTCFullYear() !== y || utc.getUTCMonth() !== mo - 1 || utc.getUTCDate() !== d) continue
    const ageDays = todayDay - Math.floor(utc.getTime() / 86_400_000)
    if (ageDays > LOG_RETENTION_DAYS) await unlink(join(dir, name)).catch(() => {})
  }
}

type LogEntry = { text: string; bytes: number; session: boolean }
let on = false, currentBase: string | null = process.dataDir, currentDay = '', target = ''
let entries: LogEntry[] = [], size = 0, timer: ReturnType<typeof setTimeout> | undefined, loaded = false, sessionSeq = 0
let writing: Promise<unknown> = Promise.resolve()
const prunedBases = new Set<string>()

function isSessionLine(line: string) { return /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}  INFO  session  /.test(line) }

function pushLine(rawLine: string) {
  let line = rawLine.length > LOG_LINE_LIMIT ? rawLine.slice(0, LOG_LINE_LIMIT) : rawLine
  let bytes = utf8Bytes(line)
  while (bytes > LOG_DAY_LIMIT - 2) {
    line = line.slice(0, Math.floor(line.length * 0.8))
    bytes = utf8Bytes(line)
  }
  entries.push({ text: line, bytes, session: entries.length === 0 && isSessionLine(line) })
  size += bytes + 1
  if (size > LOG_DAY_LIMIT && entries.length > 1) {
    const keepHead = entries[0].session
    let dropCount = 0
    const startIdx = keepHead ? 1 : 0
    for (let i = startIdx; i < entries.length - 1 && size > LOG_DAY_LIMIT; i++) {
      size -= entries[i].bytes + 1
      dropCount++
    }
    if (dropCount > 0) entries.splice(startIdx, dropCount)
  }
}

function enqueueWrite(to: string, text: string) {
  if (!to) return
  const dir = dirname(to)
  writing = writing
    .then(async () => {
      await mkdir(dir, { recursive: true })
      await writeFile(to, text)
    })
    .catch(() => {})
}

const serializeEntries = () => entries.map(e => e.text).join('\n') + '\n'

function flush() {
  timer = undefined
  if (!target || !entries.length) return
  enqueueWrite(target, serializeEntries())
}

function inferLevel(what: string): LogLevel {
  if (what === 'error' || /\b(?:failed|error|unfit|no page)\b/i.test(what)) return 'ERROR'
  if (what === 'warn' || /\b(?:warn|warnings|fallback|skipped|limit|invalid|non-2xx)\b/i.test(what)) return 'WARN'
  return 'INFO'
}

function rollDayIfNeeded(d: Date) {
  const day = dayStamp(d)
  if (day === currentDay && target) return
  if (timer) { clearTimeout(timer); timer = undefined }
  if (target && entries.length) enqueueWrite(target, serializeEntries())
  currentDay = day
  target = logPath(currentBase, d)
  entries = []; size = 0; loaded = true
  pushLine(`${timeStamp(d)}  INFO  session  ${sessionHeader()}`)
}

function record(level: LogLevel, what: string, details: unknown[]) {
  if (!on || what === 'list') return
  const d = now()
  rollDayIfNeeded(d)
  const parts = [timeStamp(d), level, redactLog(what), ...details.map(said)]
  pushLine(parts.join('  '))
  timer ??= setTimeout(flush, 40)
}

export const logInfo = (what: string, ...details: unknown[]) => record('INFO', what, details)
export const logWarn = (what: string, ...details: unknown[]) => record('WARN', what, details)
export const logError = (what: string, ...details: unknown[]) => record('ERROR', what, details)
export function log(what: string, ...details: unknown[]) { record(inferLevel(what), what, details) }

// Turned on, prunes logs > 14 days old once per base, loads any earlier lines from today's daily log, and emits a
// session header; turned off, flushes pending lines and returns immediately on repeated off calls without disk scans.
export async function setLogging(next: boolean, base = process.dataDir) {
  const d = now(), nextTarget = logPath(base, d)
  const needsStartupPrune = !!base && !prunedBases.has(base)
  if (!next || !nextTarget) {
    const wasOn = on
    on = false
    if (wasOn && timer) { clearTimeout(timer); flush() }
    if (wasOn) { loaded = false; entries = []; size = 0; currentDay = ''; target = '' }
    currentBase = base
    if (needsStartupPrune) {
      prunedBases.add(base!)
      await pruneLogs(base, d)
    }
    return writing
  }
  if (on && nextTarget === target && base === currentBase) return
  const seq = ++sessionSeq
  if (on && target && target !== nextTarget) {
    if (timer) { clearTimeout(timer); flush() }
    loaded = false; entries = []; size = 0
  }
  currentBase = base; currentDay = dayStamp(d); target = nextTarget; on = true
  if (!loaded) {
    loaded = true
    entries = []; size = 0
    if (needsStartupPrune) {
      prunedBases.add(base!)
      await pruneLogs(base, d)
    }
    await writing
    const old = await readFile(nextTarget).then(bytes => new TextDecoder().decode(bytes), () => '')
    if (!on || seq !== sessionSeq) return writing
    const arrived = entries.map(e => e.text)
    entries = []; size = 0
    for (const oldLine of old.split('\n').filter(Boolean)) pushLine(oldLine)
    pushLine(`${timeStamp(now())}  INFO  session  ${sessionHeader()}`)
    for (const item of arrived) pushLine(item)
    timer ??= setTimeout(flush, 40)
    return
  }
  record('INFO', 'session', [sessionHeader()])
}

// What is warned of or goes wrong anywhere in the app joins the trail, and is still said to the console.
for (const level of ['warn', 'error'] as const) {
  const original = console[level].bind(console)
  const tag: LogLevel = level === 'error' ? 'ERROR' : 'WARN'
  console[level] = (...args: unknown[]) => { record(tag, level, args); original(...args) }
}
export const logged = () => writing
