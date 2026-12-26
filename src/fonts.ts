// The faces a document is set in: its body, its headings and its code, for the editor, the source view, the app's
// own text and every export. Each is a CSS font-family list that falls from a face a person may have installed to
// the system's own, so the first face present draws Latin and the next CJK face draws Chinese. No list names a
// bitmap-era Song face: headings follow the body.
export const BODY = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", ' +
  '"MiSans", "Noto Sans CJK SC", "Source Han Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif'
export const MONO = '"JetBrains Mono", "Cascadia Mono", "SF Mono", Menlo, Consolas, "PingFang SC", ' +
  '"Microsoft YaHei UI", monospace'
// A book face for those who want one: lining-figure CJK and Latin serifs, never Georgia oldstyle figures or a Song
// bitmap face.
export const SERIF = '"Source Han Serif SC", "Noto Serif CJK SC", "Noto Serif SC", "Source Serif 4", ' +
  'Cambria, "Iowan Old Style", "Palatino Linotype", "PingFang SC", "Microsoft YaHei UI", serif'
export type FontKind = 'ui' | 'body' | 'mono'
// The choices Preferences offer for each face. The empty value is the default: the sans list, the code list.
// Anything else typed is kept as typed, once cleaned.
export const fontPresets: Record<FontKind, { id: string; zh: string; en: string; noteZh: string; noteEn: string; value: string }[]> = {
  ui: [
    { id: 'default', zh: '无衬线', en: 'Sans', noteZh: '本机无衬线：Inter · 苹方 · 微软雅黑',
      noteEn: 'Local sans stack: Inter · PingFang SC · Segoe UI', value: '' },
    { id: 'serif', zh: '衬线', en: 'Serif', noteZh: '本机衬线：思源宋体 · Noto Serif CJK · Cambria',
      noteEn: 'Local serif stack: Source Han Serif · Noto Serif CJK · Cambria', value: SERIF },
    { id: 'system', zh: '系统', en: 'System', noteZh: '系统默认界面字体（system-ui）',
      noteEn: 'Operating system default UI font (system-ui)', value: 'system-ui, sans-serif' },
  ],
  body: [
    { id: 'default', zh: '无衬线', en: 'Sans', noteZh: '本机无衬线：Inter · 苹方 · 微软雅黑',
      noteEn: 'Local sans stack: Inter · PingFang SC · Segoe UI', value: '' },
    { id: 'serif', zh: '衬线', en: 'Serif', noteZh: '本机衬线：思源宋体 · Noto Serif CJK · Cambria',
      noteEn: 'Local serif stack: Source Han Serif · Noto Serif CJK · Cambria', value: SERIF },
    { id: 'system', zh: '系统', en: 'System', noteZh: '系统默认界面字体（system-ui）',
      noteEn: 'Operating system default UI font (system-ui)', value: 'system-ui, sans-serif' },
  ],
  mono: [
    { id: 'default', zh: '默认', en: 'Default', noteZh: '本机等宽：JetBrains Mono · Cascadia · SF Mono · Consolas',
      noteEn: 'Local monospace: JetBrains Mono · Cascadia · SF Mono · Consolas', value: '' },
    { id: 'system', zh: '系统', en: 'System', noteZh: '系统默认等宽字体（ui-monospace）',
      noteEn: 'Operating system default monospace (ui-monospace)', value: 'ui-monospace, monospace' },
  ],
}
// Faces no list may name, however they are typed: the Song bitmap faces that draw headings thin and jagged.
const banned = /^\s*["']?(simsun|nsimsun|songti sc|songti tc|宋体|新宋体|stsong)["']?\s*$/i
// A family list as a person typed it, made safe for a style and for CSS: only letters, digits, spaces, dots,
// hyphens, underscores and quotes stay, so nothing can end a declaration, a rule or a string; no empty or banned
// names, at most 16 names and 320 characters. Nothing left is the default.
export function cleanFont(value: unknown) {
  if (typeof value !== 'string') return ''
  const names = value.replace(/[^\p{L}\p{N} ,._\-"']/gu, ' ').split(',').map(name => name.trim().replace(/\s+/g, ' '))
    .filter(name => name && !banned.test(name) && /^(["'][^"']+["']|[^"']+)$/.test(name)).slice(0, 16)
  const list = names.join(', '); return list.length > 320 ? '' : list
}
// The list for a face, given what Preferences hold: the cleaned choice, or the default. A custom list without a
// generic family appends the default fallback stack so missing fonts on another computer never leave text unreadable.
const genericFamily = /(?:^|,)\s*(?:sans-serif|serif|monospace|system-ui|ui-monospace|cursive|fantasy)\s*$/i
export function fontFor(kind: FontKind, chosen: { uiFont?: string; bodyFont?: string; monoFont?: string }) {
  const base = kind === 'mono' ? MONO : BODY
  const raw = cleanFont(kind === 'ui' ? chosen.uiFont : kind === 'body' ? chosen.bodyFont : chosen.monoFont)
  if (!raw) return base
  return genericFamily.test(raw) ? raw : `${raw}, ${base}`
}
const genericNames = new Set(['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy'])
const quoteFamily = (name: string) => {
  const bare = name.replace(/^["']|["']$/g, '').trim()
  if (!bare) return ''
  return genericNames.has(bare.toLowerCase()) ? bare.toLowerCase() : /\s/.test(bare) ? `"${bare}"` : bare
}
// Normalizes a CSS font-family list for Canvas2D (`ctx.font`) and SVG renderers: expands `system-ui` / `ui-monospace`
// to concrete OS faces, quotes multi-word family names, and inserts the platform's CJK (and on Windows/macOS, emoji)
// fallback right before the trailing generic family. Linux finds color emoji on its own without widening digits.
export function canvasFontList(list: string, os: string, mono = false, includeEmoji = true) {
  const sysSans = os === 'windows' ? ['Segoe UI', 'Microsoft YaHei UI'] : os === 'macos' ?
    ['Helvetica Neue', 'PingFang SC'] : ['Noto Sans CJK SC', 'Noto Sans SC', 'DejaVu Sans']
  const sysMono = os === 'windows' ? ['Cascadia Mono', 'Consolas', 'Microsoft YaHei UI'] : os === 'macos' ?
    ['SF Mono', 'Menlo', 'PingFang SC'] : ['DejaVu Sans Mono', 'Noto Sans CJK SC', 'Noto Sans SC']
  const cjkTail = os === 'windows' ? ['Microsoft YaHei UI', ...(includeEmoji ? ['Segoe UI Emoji', 'Segoe UI Symbol'] : [])] :
    os === 'macos' ? ['PingFang SC', ...(includeEmoji ? ['Apple Color Emoji'] : [])] :
    ['Noto Sans CJK SC', 'Noto Sans SC', 'DejaVu Sans']
  const out: string[] = [], seen = new Set<string>()
  let trailing = mono ? 'monospace' : 'sans-serif'
  const add = (raw: string) => {
    const q = quoteFamily(raw); if (!q) return
    const key = q.replace(/^"|"$/g, '').toLowerCase()
    if (genericNames.has(key)) { trailing = key; return }
    if (!seen.has(key)) { seen.add(key); out.push(q) }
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
// Which preset a stored value is, or `custom`.
export const presetOf = (kind: FontKind, value: string) =>
  fontPresets[kind].find(p => p.value === cleanFont(value))?.id ?? 'custom'
// The same list written for an HTML export's stylesheet, in double-quoted CSS.
export const cssFamily = (list: string) => list.replace(/'/g, '"')
