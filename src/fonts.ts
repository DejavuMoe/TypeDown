import { platform } from 'nsh'
import { LOCALES, type Locale } from './i18n'

// OS- and locale-aware native font stacks for interface chrome, document body/headings, code, Canvas/SVG diagrams,
// formulas, and built-in exports. Every non-custom preset prioritizes the host operating system's built-in outline
// faces tailored to the active locale (zh-Hans, zh-Hant, en, ja, ko), so CJK Han-unification glyphs match the active
// language and no list ever names a bitmap-era Song/Ming/Batang face or oldstyle-figure Georgia.
export type FontKind = 'ui' | 'body' | 'mono'
export type DesktopOs = 'macos' | 'windows' | 'linux'

const normalizeOs = (os: string): DesktopOs =>
  os === 'macos' ? 'macos' : os === 'windows' ? 'windows' : 'linux'

// Built-in CJK sans-serif faces per OS and locale (strictly outline vector faces, zero bitmap Song/Ming).
const CJK_SANS: Record<DesktopOs, Record<Locale, readonly string[]>> = {
  macos: {
    'zh-Hans': ['PingFang SC', 'Hiragino Sans GB'],
    'zh-Hant': ['PingFang TC', 'PingFang HK'],
    ja: ['Hiragino Sans', 'Hiragino Kaku Gothic ProN'],
    ko: ['Apple SD Gothic Neo'],
    en: ['PingFang SC', 'Hiragino Sans', 'Apple SD Gothic Neo'],
  },
  windows: {
    'zh-Hans': ['Microsoft YaHei UI', 'Microsoft YaHei'],
    'zh-Hant': ['Microsoft JhengHei UI', 'Microsoft JhengHei'],
    ja: ['Yu Gothic UI', 'Yu Gothic', 'Meiryo UI'],
    ko: ['Malgun Gothic'],
    en: ['Microsoft YaHei UI', 'Yu Gothic UI', 'Malgun Gothic'],
  },
  linux: {
    'zh-Hans': ['Noto Sans CJK SC', 'Source Han Sans SC', 'Noto Sans SC'],
    'zh-Hant': ['Noto Sans CJK TC', 'Noto Sans CJK HK', 'Source Han Sans TC', 'Noto Sans TC'],
    ja: ['Noto Sans CJK JP', 'Source Han Sans JP', 'Noto Sans JP'],
    ko: ['Noto Sans CJK KR', 'Source Han Sans KR', 'Noto Sans KR'],
    en: ['Noto Sans CJK SC', 'Noto Sans CJK JP', 'Noto Sans CJK KR'],
  },
}

// Quality outline CJK serif candidates per OS and locale, probed for local availability in Template Recommended exports.
const CJK_SERIF: Record<DesktopOs, Record<Locale, readonly string[]>> = {
  macos: {
    'zh-Hans': ['Source Han Serif SC', 'Noto Serif CJK SC', 'Noto Serif SC'],
    'zh-Hant': ['Source Han Serif TC', 'Noto Serif CJK TC', 'Noto Serif TC'],
    ja: ['Hiragino Mincho ProN', 'YuMincho', 'Source Han Serif JP', 'Noto Serif CJK JP', 'Noto Serif JP'],
    ko: ['AppleMyungjo', 'Source Han Serif K', 'Source Han Serif KR', 'Noto Serif CJK KR', 'Noto Serif KR'],
    en: ['Source Han Serif SC', 'Noto Serif CJK SC', 'Hiragino Mincho ProN', 'AppleMyungjo'],
  },
  windows: {
    'zh-Hans': ['Source Han Serif SC', 'Noto Serif CJK SC', 'Noto Serif SC'],
    'zh-Hant': ['Source Han Serif TC', 'Noto Serif CJK TC', 'Noto Serif TC'],
    ja: ['Yu Mincho', 'Source Han Serif JP', 'Noto Serif CJK JP', 'Noto Serif JP'],
    ko: ['Source Han Serif K', 'Source Han Serif KR', 'Noto Serif CJK KR', 'Noto Serif KR'],
    en: ['Source Han Serif SC', 'Noto Serif CJK SC', 'Yu Mincho'],
  },
  linux: {
    'zh-Hans': ['Noto Serif CJK SC', 'Source Han Serif SC', 'Noto Serif SC'],
    'zh-Hant': ['Noto Serif CJK TC', 'Source Han Serif TC', 'Noto Serif TC'],
    ja: ['Noto Serif CJK JP', 'Source Han Serif JP', 'Noto Serif JP'],
    ko: ['Noto Serif CJK KR', 'Source Han Serif KR', 'Source Han Serif K', 'Noto Serif KR'],
    en: ['Noto Serif CJK SC', 'Source Han Serif SC', 'Noto Serif CJK JP'],
  },
}

const genericNames = new Set(['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy'])
const cssKeywords = new Set([...genericNames, 'system-ui', 'ui-monospace', '-apple-system', 'blinkmacsystemfont'])

const quoteFamily = (name: string) => {
  const bare = name.replace(/^["']|["']$/g, '').trim()
  if (!bare) return ''
  const low = bare.toLowerCase()
  if (genericNames.has(low)) return low
  if (cssKeywords.has(low)) return bare
  return /\s/.test(bare) ? `"${bare}"` : bare
}

const formatList = (families: readonly string[]) => {
  const out: string[] = [], seen = new Set<string>()
  for (const raw of families) {
    const q = quoteFamily(raw)
    if (!q) continue
    const key = q.replace(/^"|"$/g, '').toLowerCase()
    if (!seen.has(key)) { seen.add(key); out.push(q) }
  }
  return out.join(', ')
}

export function cjkSansFor(os: string = platform.os, locale: Locale = 'zh-Hans'): readonly string[] {
  return CJK_SANS[normalizeOs(os)][locale]
}

export function cjkSerifCandidatesFor(os: string = platform.os, locale: Locale = 'zh-Hans'): readonly string[] {
  return CJK_SERIF[normalizeOs(os)][locale]
}

export function sansStackFor(os: string = platform.os, locale: Locale = 'zh-Hans'): string {
  const host = normalizeOs(os), cjk = CJK_SANS[host][locale]
  if (host === 'macos') {
    return formatList(['-apple-system', 'BlinkMacSystemFont', 'SF Pro', 'Helvetica Neue', ...cjk, 'sans-serif'])
  }
  if (host === 'windows') {
    return formatList(['Segoe UI', ...cjk, 'sans-serif'])
  }
  return formatList(['Noto Sans', ...(locale === 'en' ? ['Ubuntu', 'Cantarell', 'DejaVu Sans', ...cjk] :
    [...cjk, 'Ubuntu', 'Cantarell', 'DejaVu Sans']), 'sans-serif'])
}

export function serifStackFor(os: string = platform.os, locale: Locale = 'zh-Hans'): string {
  const host = normalizeOs(os), serifs = CJK_SERIF[host][locale], safeCjk = CJK_SANS[host][locale][0]
  if (host === 'macos') {
    const lead = locale === 'ja' || locale === 'ko'
      ? [serifs[0], 'Iowan Old Style', 'Charter', 'Palatino', ...serifs.slice(1)]
      : ['Iowan Old Style', 'Charter', 'Palatino', ...serifs]
    return formatList([...lead, safeCjk, 'serif'])
  }
  if (host === 'windows') {
    const lead = locale === 'ja'
      ? [serifs[0], 'Cambria', 'Palatino Linotype', ...serifs.slice(1)]
      : ['Cambria', 'Palatino Linotype', ...serifs]
    return formatList([...lead, safeCjk, 'serif'])
  }
  return formatList(['Noto Serif', ...serifs, 'DejaVu Serif', 'Liberation Serif', safeCjk, 'serif'])
}

export function monoStackFor(os: string = platform.os, locale: Locale = 'zh-Hans'): string {
  const host = normalizeOs(os), cjk = CJK_SANS[host][locale][0]
  if (host === 'macos') return formatList(['SF Mono', 'Menlo', 'Monaco', cjk, 'monospace'])
  if (host === 'windows') return formatList(['Cascadia Mono', 'Consolas', cjk, 'monospace'])
  return formatList(['Noto Sans Mono', 'DejaVu Sans Mono', 'Liberation Mono', cjk, 'monospace'])
}

export function systemStackFor(kind: FontKind, os: string = platform.os, locale: Locale = 'zh-Hans'): string {
  const host = normalizeOs(os), cjk = CJK_SANS[host][locale][0]
  if (kind === 'mono') {
    if (host === 'macos') return formatList(['ui-monospace', 'SF Mono', 'Menlo', cjk, 'monospace'])
    if (host === 'windows') return formatList(['ui-monospace', 'Cascadia Mono', 'Consolas', cjk, 'monospace'])
    return formatList(['ui-monospace', 'Noto Sans Mono', 'DejaVu Sans Mono', cjk, 'monospace'])
  }
  if (host === 'macos') return formatList(['system-ui', '-apple-system', cjk, 'sans-serif'])
  if (host === 'windows') return formatList(['system-ui', 'Segoe UI', cjk, 'sans-serif'])
  return formatList(['system-ui', cjk, 'Cantarell', 'DejaVu Sans', 'sans-serif'])
}

// Host-resolved defaults exported for callers and tests.
export const BODY = sansStackFor(platform.os, 'zh-Hans')
export const MONO = monoStackFor(platform.os, 'zh-Hans')
export const SERIF = serifStackFor(platform.os, 'zh-Hans')

const ALL_OSES: readonly DesktopOs[] = ['macos', 'windows', 'linux']
// Historical hardcoded strings from <= v0.2.10 (and resolved preset stacks) map seamlessly to semantic preset IDs.
const LEGACY_DEFAULT_SANS = new Set([
  'default',
  'sans',
  'inter, -apple-system, blinkmacsystemfont, "segoe ui", "pingfang sc", "hiragino sans gb", "misans", "noto sans cjk sc", "source han sans sc", "microsoft yahei ui", "microsoft yahei", sans-serif',
  'inter, -apple-system, blinkmacsystemfont, "segoe ui", "pingfang sc", "hiragino sans gb", "noto sans cjk sc", "source han sans sc", "microsoft yahei ui", "microsoft yahei", sans-serif',
  ...ALL_OSES.flatMap(os => LOCALES.map(loc => sansStackFor(os, loc).toLowerCase())),
])
const LEGACY_DEFAULT_MONO = new Set([
  'default',
  'mono',
  '"jetbrains mono", "cascadia mono", "sf mono", menlo, consolas, "pingfang sc", "microsoft yahei ui", monospace',
  ...ALL_OSES.flatMap(os => LOCALES.map(loc => monoStackFor(os, loc).toLowerCase())),
])
const LEGACY_SERIF = new Set([
  'serif',
  '"source han serif sc", "noto serif cjk sc", "noto serif sc", "source serif 4", cambria, "iowan old style", "palatino linotype", "pingfang sc", "microsoft yahei ui", serif',
  'georgia, "noto serif cjk sc", "source han serif sc", "noto serif sc", serif',
  ...ALL_OSES.flatMap(os => LOCALES.map(loc => serifStackFor(os, loc).toLowerCase())),
])
const LEGACY_SYSTEM_SANS = new Set([
  'system', 'system-ui, sans-serif', 'system-ui',
  ...ALL_OSES.flatMap(os => LOCALES.map(loc => systemStackFor('ui', os, loc).toLowerCase())),
])
const LEGACY_SYSTEM_MONO = new Set([
  'system', 'ui-monospace, monospace', 'ui-monospace',
  ...ALL_OSES.flatMap(os => LOCALES.map(loc => systemStackFor('mono', os, loc).toLowerCase())),
])

// The choices Preferences offer for each face. Non-custom presets store semantic identifiers ('', 'serif', 'system').
export const fontPresets: Record<FontKind, { id: string; zh: string; en: string; noteZh: string; noteEn: string; value: string }[]> = {
  ui: [
    { id: 'default', zh: '无衬线', en: 'Sans', noteZh: fontSubtitle('ui', 'default', platform.os, 'zh-Hans'),
      noteEn: fontSubtitle('ui', 'default', platform.os, 'en'), value: '' },
    { id: 'serif', zh: '衬线', en: 'Serif', noteZh: fontSubtitle('ui', 'serif', platform.os, 'zh-Hans'),
      noteEn: fontSubtitle('ui', 'serif', platform.os, 'en'), value: 'serif' },
    { id: 'system', zh: '系统', en: 'System', noteZh: fontSubtitle('ui', 'system', platform.os, 'zh-Hans'),
      noteEn: fontSubtitle('ui', 'system', platform.os, 'en'), value: 'system' },
  ],
  body: [
    { id: 'default', zh: '无衬线', en: 'Sans', noteZh: fontSubtitle('body', 'default', platform.os, 'zh-Hans'),
      noteEn: fontSubtitle('body', 'default', platform.os, 'en'), value: '' },
    { id: 'serif', zh: '衬线', en: 'Serif', noteZh: fontSubtitle('body', 'serif', platform.os, 'zh-Hans'),
      noteEn: fontSubtitle('body', 'serif', platform.os, 'en'), value: 'serif' },
    { id: 'system', zh: '系统', en: 'System', noteZh: fontSubtitle('body', 'system', platform.os, 'zh-Hans'),
      noteEn: fontSubtitle('body', 'system', platform.os, 'en'), value: 'system' },
  ],
  mono: [
    { id: 'default', zh: '默认', en: 'Default', noteZh: fontSubtitle('mono', 'default', platform.os, 'zh-Hans'),
      noteEn: fontSubtitle('mono', 'default', platform.os, 'en'), value: '' },
    { id: 'system', zh: '系统', en: 'System', noteZh: fontSubtitle('mono', 'system', platform.os, 'zh-Hans'),
      noteEn: fontSubtitle('mono', 'system', platform.os, 'en'), value: 'system' },
  ],
}

// Concise subtitle listing only the current OS + active locale's actual resolved built-in font names.
export function fontSubtitle(
  kind: FontKind,
  presetId: string,
  os: string = platform.os,
  locale: Locale = 'zh-Hans',
): string {
  const host = normalizeOs(os), cjk = CJK_SANS[host][locale][0]
  if (kind === 'mono') {
    const base = host === 'macos' ? ['SF Mono', 'Menlo'] : host === 'windows' ? ['Cascadia Mono', 'Consolas'] :
      ['Noto Sans Mono', 'DejaVu Sans Mono']
    if (presetId === 'system') return ['ui-monospace', ...base].join(' · ')
    return (locale === 'en' ? base : [...base, cjk]).join(' · ')
  }
  if (presetId === 'serif') {
    if (host === 'macos') {
      if (locale === 'ja') return 'Hiragino Mincho ProN · Iowan Old Style'
      if (locale === 'ko') return 'AppleMyungjo · Iowan Old Style'
      if (locale === 'en') return 'Iowan Old Style · Charter · Palatino'
      return `Iowan Old Style · ${CJK_SERIF.macos[locale][0]}`
    }
    if (host === 'windows') {
      if (locale === 'ja') return 'Yu Mincho · Cambria'
      if (locale === 'en') return 'Cambria · Palatino Linotype'
      return `Cambria · ${CJK_SERIF.windows[locale][0]}`
    }
    return locale === 'en' ? 'Noto Serif · DejaVu Serif' : `Noto Serif · ${CJK_SERIF.linux[locale][0]}`
  }
  if (presetId === 'system') {
    const uiBase = host === 'macos' ? 'SF Pro' : host === 'windows' ? 'Segoe UI' : 'Noto Sans'
    return locale === 'en' ? `system-ui · ${uiBase}` : `system-ui · ${uiBase} · ${cjk}`
  }
  if (host === 'macos') return locale === 'en' ? 'SF Pro · Helvetica Neue' : `SF Pro · ${cjk}`
  if (host === 'windows') return locale === 'en' ? 'Segoe UI' : `Segoe UI · ${cjk}`
  return locale === 'en' ? 'Noto Sans · DejaVu Sans' : `Noto Sans · ${cjk}`
}

export function fontPlaceholder(kind: FontKind, os: string = platform.os, locale: Locale = 'zh-Hans'): string {
  const host = normalizeOs(os), cjk = CJK_SANS[host][locale][0]
  if (kind === 'mono') {
    const lead = host === 'macos' ? '"SF Mono", Menlo' : host === 'windows' ? '"Cascadia Mono", Consolas' :
      '"Noto Sans Mono", "DejaVu Sans Mono"'
    return `${lead}, monospace`
  }
  const lead = host === 'macos' ? '"SF Pro"' : host === 'windows' ? '"Segoe UI"' : '"Noto Sans"'
  return locale === 'en' ? `${lead}, sans-serif` : `${lead}, "${cjk}", sans-serif`
}

// Legacy bitmap CJK faces that no list may name, however they are typed.
export const BANNED_BITMAP_FACE_RE =
  /^\s*["']?(simsun|nsimsun|songti sc|songti tc|stsong|宋体|新宋体|pmingliu|mingliu|细明体|新细明体|細明體|新細明體|batang|batangche|dotum|dotumche|gulim|gulimche|ms mincho|ms pmincho|ms gothic|ms pgothic)["']?\s*$/i

// A family list as a person typed it, made safe for a style and for CSS: only letters, digits, spaces, dots,
// hyphens, underscores and quotes stay, so nothing can end a declaration, a rule or a string; no empty or banned
// names, at most 16 names and 320 characters. Nothing left is the default.
export function cleanFont(value: unknown) {
  if (typeof value !== 'string') return ''
  const names = value.replace(/[^\p{L}\p{N} ,._\-"']/gu, ' ').split(',').map(name => name.trim().replace(/\s+/g, ' '))
    .filter(name => name && !BANNED_BITMAP_FACE_RE.test(name) && /^(["'][^"']+["']|[^"']+)$/.test(name)).slice(0, 16)
  const list = names.join(', '); return list.length > 320 ? '' : list
}

// Canonicalizes a stored or incoming preference value into semantic '', 'serif', 'system', or a cleaned custom list.
export function normalizeFontChoice(kind: FontKind, value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  const rawLow = trimmed.replace(/\s+/g, ' ').toLowerCase()
  if (kind === 'mono') {
    if (LEGACY_DEFAULT_MONO.has(rawLow)) return ''
    if (LEGACY_SYSTEM_MONO.has(rawLow)) return 'system'
  } else {
    if (LEGACY_DEFAULT_SANS.has(rawLow)) return ''
    if (LEGACY_SERIF.has(rawLow)) return 'serif'
    if (LEGACY_SYSTEM_SANS.has(rawLow)) return 'system'
  }
  const cleaned = cleanFont(trimmed)
  if (!cleaned) return ''
  const low = cleaned.toLowerCase()
  if (kind === 'mono') {
    if (LEGACY_DEFAULT_MONO.has(low)) return ''
    if (LEGACY_SYSTEM_MONO.has(low)) return 'system'
  } else {
    if (LEGACY_DEFAULT_SANS.has(low)) return ''
    if (LEGACY_SERIF.has(low)) return 'serif'
    if (LEGACY_SYSTEM_SANS.has(low)) return 'system'
  }
  return cleaned
}

// Which preset a stored value is ('default' | 'serif' | 'system'), or 'custom'.
export function presetOf(kind: FontKind, value: string): string {
  const norm = normalizeFontChoice(kind, value)
  if (!norm) return 'default'
  if (norm === 'serif' && kind !== 'mono') return 'serif'
  if (norm === 'system') return 'system'
  return 'custom'
}

// Resolves a CSS font-family list for the active OS and locale. Custom lists without a trailing generic family
// append the host OS + locale default fallback stack so missing fonts never leave text unreadable.
const genericFamily = /(?:^|,)\s*(?:sans-serif|serif|monospace|system-ui|ui-monospace|cursive|fantasy)\s*$/i
export function fontFor(
  kind: FontKind,
  chosen: { uiFont?: string; bodyFont?: string; monoFont?: string },
  os: string = platform.os,
  locale: Locale = 'zh-Hans',
): string {
  const raw = kind === 'ui' ? chosen.uiFont : kind === 'body' ? chosen.bodyFont : chosen.monoFont
  const norm = normalizeFontChoice(kind, raw)
  const base = kind === 'mono' ? monoStackFor(os, locale) : sansStackFor(os, locale)
  if (!norm) return base
  if (norm === 'serif' && kind !== 'mono') return serifStackFor(os, locale)
  if (norm === 'system') return systemStackFor(kind, os, locale)
  return genericFamily.test(norm) ? norm : `${norm}, ${base}`
}

// Normalizes a CSS font-family list for Canvas2D (`ctx.font`) and SVG renderers: expands `system-ui` / `ui-monospace`
// to concrete OS faces, quotes multi-word family names, and inserts the platform's locale-aware CJK (and on
// Windows/macOS, emoji) fallback right before the trailing generic family.
export function canvasFontList(
  list: string,
  os: string,
  mono = false,
  includeEmoji = true,
  locale: Locale = 'zh-Hans',
) {
  const host = normalizeOs(os), cjk = CJK_SANS[host][locale]
  const sysSans = host === 'windows' ? ['Segoe UI', ...cjk] : host === 'macos' ?
    ['SF Pro', 'Helvetica Neue', ...cjk] : ['Noto Sans', ...cjk, 'DejaVu Sans']
  const sysMono = host === 'windows' ? ['Cascadia Mono', 'Consolas', ...cjk] : host === 'macos' ?
    ['SF Mono', 'Menlo', ...cjk] : ['Noto Sans Mono', 'DejaVu Sans Mono', ...cjk]
  const cjkTail = host === 'windows' ? [...cjk, ...(includeEmoji ? ['Segoe UI Emoji', 'Segoe UI Symbol'] : [])] :
    host === 'macos' ? [...cjk, ...(includeEmoji ? ['Apple Color Emoji'] : [])] :
    [...cjk, 'DejaVu Sans']
  const out: string[] = [], seen = new Set<string>()
  let trailing = mono ? 'monospace' : 'sans-serif'
  const add = (raw: string) => {
    const bare = raw.replace(/^["']|["']$/g, '').trim()
    if (!bare) return
    const low = bare.toLowerCase()
    if (genericNames.has(low)) { trailing = low; return }
    const q = /\s/.test(bare) ? `"${bare}"` : bare
    if (!seen.has(low)) { seen.add(low); out.push(q) }
  }
  for (const part of list.split(',')) {
    const bare = part.trim().replace(/^["']|["']$/g, '').trim(), low = bare.toLowerCase()
    if (!bare) continue
    if (low === 'system-ui') { for (const f of sysSans) add(f); continue }
    if (low === 'ui-monospace') { for (const f of sysMono) add(f); continue }
    add(bare)
  }
  for (const f of cjkTail) add(f)
  out.push(trailing)
  return out.join(', ')
}

// The same list written for an HTML export's stylesheet, in double-quoted CSS.
export const cssFamily = (list: string) => list.replace(/'/g, '"')
