// The papers TypeDown is written and exported on, as plain data. Warm Paper and Charcoal Ink are the two themes
// `nsh.json` is built with; Kami Editorial is an original third paper (warm parchment, deep ink, one muted ink-blue,
// sand hairlines and serif headings) that the app puts on while it runs, with `setTheme`. Nothing here reads the
// preferences or the platform, so a test can check every palette on its own.
export type Appearance = 'system' | 'light' | 'dark' | 'kami'
// What a thing drawn by TypeDown (a diagram, a formula, colored code) wears: the paper it is on. `mono` is the
// ink-saving print of the Minimal template.
export type Look = 'light' | 'dark' | 'kami' | 'mono'
export const looks: Look[] = ['light', 'dark', 'kami', 'mono']
export const lookName = (look: Look | boolean): Look => look === true ? 'dark' : look === false ? 'light' : look
type Tokens = Record<string, string>
const light: Tokens = {
  background: '#FAF9F5', foreground: '#25282D', card: '#FFFFFF', 'card-foreground': '#25282D',
  popover: '#FAF9F5', 'popover-foreground': '#25282D', primary: '#3A62A8', 'primary-foreground': '#FFFFFF',
  secondary: '#EFEDE6', 'secondary-foreground': '#25282D', muted: '#F1EFE9', 'muted-foreground': '#676C75',
  accent: '#EBE9E1', 'accent-foreground': '#25282D', destructive: '#CC3D31', border: '#E4E1D8',
  input: '#DCD8CE', ring: '#3A62A8', sidebar: '#F2F1EC', 'sidebar-foreground': '#3B3F46',
  'sidebar-primary': '#3A62A8', 'sidebar-primary-foreground': '#FFFFFF', 'sidebar-accent': '#E6E4DC',
  'sidebar-accent-foreground': '#25282D', 'sidebar-border': '#E4E1D8', 'sidebar-ring': '#3A62A8',
  folder: '#C07D28', warning: '#B86E12' }
const dark: Tokens = {
  background: '#16181C', foreground: '#E3E5E8', card: '#1E2126', 'card-foreground': '#E3E5E8',
  popover: '#181A1F', 'popover-foreground': '#E3E5E8', primary: '#8FB4E8', 'primary-foreground': '#0B1220',
  secondary: '#23262C', 'secondary-foreground': '#E3E5E8', muted: '#1F2227', 'muted-foreground': '#9AA1AB',
  accent: '#282C33', 'accent-foreground': '#E3E5E8', destructive: '#FF8A7A', border: '#2B2F36',
  input: '#343943', ring: '#8FB4E8', sidebar: '#121417', 'sidebar-foreground': '#C9CDD3',
  'sidebar-primary': '#8FB4E8', 'sidebar-primary-foreground': '#0B1220', 'sidebar-accent': '#1E2126',
  'sidebar-accent-foreground': '#E3E5E8', 'sidebar-border': '#22252B', 'sidebar-ring': '#8FB4E8',
  folder: '#E5A94C', warning: '#F0B45A' }
// Kami Editorial: parchment #FBF8F1, ink #1F2430, the ink-blue accent #2B4C7E and the sand rule #E5DEC9.
const kami: Tokens = {
  background: '#FBF8F1', foreground: '#1F2430', card: '#FFFDF8', 'card-foreground': '#1F2430',
  popover: '#FFFCF5', 'popover-foreground': '#1F2430', primary: '#2B4C7E', 'primary-foreground': '#FFFFFF',
  secondary: '#F1EBDB', 'secondary-foreground': '#1F2430', muted: '#F4EFE1', 'muted-foreground': '#666459',
  accent: '#EDE6D3', 'accent-foreground': '#1F2430', destructive: '#B83A2E', border: '#E5DEC9',
  input: '#D9D1BA', ring: '#2B4C7E', sidebar: '#F4EFE2', 'sidebar-foreground': '#383D49',
  'sidebar-primary': '#2B4C7E', 'sidebar-primary-foreground': '#FFFFFF', 'sidebar-accent': '#EAE3D0',
  'sidebar-accent-foreground': '#1F2430', 'sidebar-border': '#E5DEC9', 'sidebar-ring': '#2B4C7E',
  folder: '#A8741F', warning: '#A5600E' }
export const palettes = { light, dark, kami }
export const radius = '0.5rem'
// The theme `setTheme` is given: the light section is the paper the light appearance shows, the dark section
// always Charcoal Ink. Kami Editorial lives in the light section, so the system's own appearance still decides
// between it and the night page.
// The faces chosen go in as Tailwind's `font-sans` and `font-mono`, which the app's own text is set in.
export const themeOf = (paper: 'light' | 'kami', fonts?: { sans: string; mono: string }) => ({ cssVars: {
  theme: { radius, ...fonts ? { 'font-sans': fonts.sans, 'font-mono': fonts.mono } : {} },
  light: { ...palettes[paper] }, dark: { ...dark } } })
// Which paper the editor wears: the appearance chosen, and for System the light paper preferred, over the
// appearance the system shows.
export type Scheme = 'light' | 'dark'
export const looking = (appearance: Appearance, systemLight: 'light' | 'kami', scheme: Scheme): Look =>
  appearance === 'kami' ? 'kami' : appearance === 'dark' ? 'dark' : appearance === 'light' ? 'light' :
  scheme === 'dark' ? 'dark' : systemLight
// The light paper a choice puts in the theme's light section, and the scheme it asks the system for.
export const paperOf = (appearance: Appearance, systemLight: 'light' | 'kami'): 'light' | 'kami' =>
  appearance === 'kami' ? 'kami' : appearance === 'system' ? systemLight : 'light'
export const schemeOf = (appearance: Appearance): 'light' | 'dark' | 'system' =>
  appearance === 'kami' ? 'light' : appearance
// The miniature of a paper that Preferences draw: paper, ink, a sand rule, the accent and a tint for code and
// table heads, and whether its title is set in serif.
export type Swatch = { paper: string; ink: string; rule: string; accent: string; tint: string; serif: boolean }
export const swatches: Record<Look, Swatch> = {
  light: { paper: light.background, ink: light.foreground, rule: light.border, accent: light.primary, tint: light.muted,
    serif: false },
  dark: { paper: dark.background, ink: dark.foreground, rule: dark.border, accent: dark.primary, tint: dark.muted,
    serif: false },
  kami: { paper: kami.background, ink: kami.foreground, rule: kami.border, accent: kami.primary, tint: kami.secondary,
    serif: true },
  mono: { paper: '#FFFFFF', ink: '#111111', rule: '#BBBBBB', accent: '#111111', tint: '#FFFFFF', serif: false } }
// The four print templates every export (PDF, long image, printable HTML) can wear.
export type TemplateId = 'editorial' | 'tech' | 'social' | 'minimal'
export const templateIds: TemplateId[] = ['editorial', 'tech', 'social', 'minimal']
export type Template = { id: TemplateId; zh: string; en: string; aboutZh: string; aboutEn: string; swatch: Swatch
  // The colors of the miniature that stands for the template in the Export sheet.
  frame?: string }
export const templates: Record<TemplateId, Template> = {
  editorial: { id: 'editorial', zh: '纸墨长文', en: 'Editorial', aboutZh: '书页般的长文：近白纸面、深墨正文、墨蓝细线，PDF 带页眉页码。',
    aboutEn: 'Book-like essays: near-white paper, deep ink, ink-blue rules; PDF gets a running header and ' +
      'page numbers.',
    swatch: { paper: '#FDFCF9', ink: '#1E2229', rule: '#E5E3DC', accent: '#2B4C7E', tint: '#F3F1EC', serif: true } },
  tech: { id: 'tech', zh: '技术文档', en: 'Tech Spec', aboutZh: '清爽的白纸与紧凑层级：整宽表格、带语言徽标的代码块。',
    aboutEn: 'Crisp paper and a dense hierarchy: full-width tables and code blocks with language badges.',
    swatch: { paper: '#FFFFFF', ink: '#15181E', rule: '#D5DBE3', accent: '#0B5FC4', tint: '#EDF2F9', serif: false } },
  social: { id: 'social', zh: '分享长图', en: 'Social Card', aboutZh: '适合小红书、即刻、X 与微信：暖色纹理底、悬浮卡片、底部署名与字数。',
    aboutEn: 'Made to share: a textured warm frame, a raised card, and a colophon with title and word count.',
    swatch: { paper: '#FBF8F1', ink: '#1F2430', rule: '#E5DEC9', accent: '#2B4C7E', tint: '#F1EBDB', serif: true },
    frame: '#E6DCC6' },
  minimal: { id: 'minimal', zh: '极简打印', en: 'Minimal Print', aboutZh: '纯白纸、纯黑墨，没有任何底色，不浪费墨水，A4 分页最稳。',
    aboutEn: 'Pure white, pure ink, no background fills: nothing wasted on the printer, tidy on A4.',
    swatch: swatches.mono } }
export const isTemplate = (value: unknown): value is TemplateId => templateIds.includes(value as TemplateId)
