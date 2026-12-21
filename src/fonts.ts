// The faces a document is set in: its body, its headings and its code, for the editor, the source view, the app's
// own text and every export. Each is a CSS font-family list that falls from a face a person may have installed to
// the system's own, so the first face present draws Latin and the next CJK face draws Chinese. No list names a
// bitmap-era Song face: headings follow the body unless a person picks otherwise.
export const BODY = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", ' +
  '"MiSans", "Noto Sans CJK SC", "Source Han Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif'
export const MONO = '"JetBrains Mono", "Cascadia Mono", "SF Mono", Menlo, Consolas, "PingFang SC", ' +
  '"Microsoft YaHei UI", monospace'
// A book face for those who want one, with CJK serifs that render well on screen, never a Song bitmap face.
export const SERIF = 'Georgia, "Noto Serif CJK SC", "Source Han Serif SC", "Noto Serif SC", "PingFang SC", ' +
  '"Microsoft YaHei UI", serif'
export type FontKind = 'body' | 'heading' | 'mono'
// The choices Preferences offer for each face. The empty value is the default: the body list, the body for
// headings, the code list. Anything else typed is kept as typed, once cleaned.
export const fontPresets: Record<FontKind, { id: string; zh: string; en: string; value: string }[]> = {
  body: [{ id: 'default', zh: '无衬线', en: 'Sans', value: '' },
    { id: 'serif', zh: '衬线', en: 'Serif', value: SERIF },
    { id: 'system', zh: '系统', en: 'System', value: 'system-ui, sans-serif' }],
  heading: [{ id: 'default', zh: '同正文', en: 'As body', value: '' },
    { id: 'sans', zh: '无衬线', en: 'Sans', value: BODY },
    { id: 'serif', zh: '衬线', en: 'Serif', value: SERIF }],
  mono: [{ id: 'default', zh: '等宽', en: 'Monospace', value: '' },
    { id: 'system', zh: '系统等宽', en: 'System', value: 'ui-monospace, monospace' }] }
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
// The list for a face, given what Preferences hold: the cleaned choice, or the default.
export function fontFor(kind: FontKind, chosen: { bodyFont?: string; headingFont?: string; monoFont?: string }) {
  const body = cleanFont(chosen.bodyFont) || BODY
  return kind === 'body' ? body : kind === 'heading' ? cleanFont(chosen.headingFont) || body :
    cleanFont(chosen.monoFont) || MONO
}
// Which preset a stored value is, or `custom`.
export const presetOf = (kind: FontKind, value: string) =>
  fontPresets[kind].find(p => p.value === cleanFont(value))?.id ?? 'custom'
// The same list written for an HTML export's stylesheet, in double-quoted CSS.
export const cssFamily = (list: string) => list.replace(/'/g, '"')
