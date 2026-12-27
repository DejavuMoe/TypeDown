// The papers TypeDown is written and exported on, as plain data. Warm Paper and Charcoal Ink are the two themes
// `nsh.json` is built with; Kami Editorial is an original third paper (warm parchment, deep ink, one muted ink-blue,
// and sand hairlines harmonized with built-in exports, while respecting Appearance → Fonts) that the app puts on
// while it runs, with `setTheme`. Nothing here reads the preferences or the platform, so a test can check every
// palette on its own.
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
// Kami Editorial: warm parchment #F5F4ED, deep ink #141413, ink-blue accent #1B365D and sand rule #E8E6DC,
// harmonized with built-in parchment exports while staying decoupled from export templates.
const kami: Tokens = {
  background: '#F5F4ED', foreground: '#141413', card: '#FAF9F5', 'card-foreground': '#141413',
  popover: '#FAF9F5', 'popover-foreground': '#141413', primary: '#1B365D', 'primary-foreground': '#FFFFFF',
  secondary: '#EFECE3', 'secondary-foreground': '#141413', muted: '#ECEAE0', 'muted-foreground': '#5E5D57',
  accent: '#E6E3D7', 'accent-foreground': '#141413', destructive: '#B83A2E', border: '#E8E6DC',
  input: '#DDD9CC', ring: '#1B365D', sidebar: '#EFECE3', 'sidebar-foreground': '#353532',
  'sidebar-primary': '#1B365D', 'sidebar-primary-foreground': '#FFFFFF', 'sidebar-accent': '#E4E0D3',
  'sidebar-accent-foreground': '#141413', 'sidebar-border': '#E3E0D4', 'sidebar-ring': '#1B365D',
  folder: '#9E6E21', warning: '#9E5A14' }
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
// Cohesive Icy-style quiet semantic alert palettes (~8% soft tinted background, refined title ink, and warm-neutral
// border-only monochrome degradation for Minimal Print).
export type AlertKind = 'note' | 'tip' | 'important' | 'warning' | 'caution'
export const alertKinds: AlertKind[] = ['note', 'tip', 'important', 'warning', 'caution']
export const isAlertKind = (value: unknown): value is AlertKind => alertKinds.includes(value as AlertKind)
export type AlertMeta = { zh: string; en: string }
export const alertMeta: Record<AlertKind, AlertMeta> = {
  note: { zh: '备注', en: 'Note' },
  tip: { zh: '提示', en: 'Tip' },
  important: { zh: '重要', en: 'Important' },
  warning: { zh: '警告', en: 'Warning' },
  caution: { zh: '注意', en: 'Caution' },
}
export type AlertTone = { bg: string | null; border: string; title: string; icon: string; ink: string }
export const alertPalettes: Record<Look, Record<AlertKind, AlertTone>> = {
  light: {
    note: { bg: 'rgba(58, 98, 168, 0.08)', border: 'rgba(58, 98, 168, 0.22)', title: '#2E5291', icon: '#3A62A8', ink: '#25282D' },
    tip: { bg: 'rgba(43, 122, 86, 0.08)', border: 'rgba(43, 122, 86, 0.22)', title: '#236647', icon: '#2B7A56', ink: '#25282D' },
    important: { bg: 'rgba(116, 78, 168, 0.08)', border: 'rgba(116, 78, 168, 0.22)', title: '#5F3E8E', icon: '#744EA8', ink: '#25282D' },
    warning: { bg: 'rgba(184, 110, 18, 0.08)', border: 'rgba(184, 110, 18, 0.24)', title: '#96580C', icon: '#B86E12', ink: '#25282D' },
    caution: { bg: 'rgba(196, 59, 49, 0.08)', border: 'rgba(196, 59, 49, 0.22)', title: '#A82E25', icon: '#C43B31', ink: '#25282D' },
  },
  kami: {
    note: { bg: 'rgba(27, 54, 93, 0.075)', border: 'rgba(27, 54, 93, 0.20)', title: '#1B365D', icon: '#1B365D', ink: '#262624' },
    tip: { bg: 'rgba(46, 107, 78, 0.075)', border: 'rgba(46, 107, 78, 0.20)', title: '#275B42', icon: '#2E6B4E', ink: '#262624' },
    important: { bg: 'rgba(104, 68, 148, 0.075)', border: 'rgba(104, 68, 148, 0.20)', title: '#5A3A82', icon: '#684494', ink: '#262624' },
    warning: { bg: 'rgba(158, 90, 20, 0.08)', border: 'rgba(158, 90, 20, 0.22)', title: '#8C4E10', icon: '#9E5A14', ink: '#262624' },
    caution: { bg: 'rgba(176, 52, 42, 0.08)', border: 'rgba(176, 52, 42, 0.22)', title: '#9A2B22', icon: '#B0342A', ink: '#262624' },
  },
  dark: {
    note: { bg: 'rgba(143, 180, 232, 0.13)', border: 'rgba(143, 180, 232, 0.26)', title: '#9DC0EE', icon: '#8FB4E8', ink: '#E3E5E8' },
    tip: { bg: 'rgba(116, 198, 157, 0.13)', border: 'rgba(116, 198, 157, 0.26)', title: '#8ED2B0', icon: '#74C69D', ink: '#E3E5E8' },
    important: { bg: 'rgba(184, 152, 232, 0.13)', border: 'rgba(184, 152, 232, 0.26)', title: '#C7ACEF', icon: '#B898E8', ink: '#E3E5E8' },
    warning: { bg: 'rgba(240, 180, 90, 0.13)', border: 'rgba(240, 180, 90, 0.28)', title: '#F4C374', icon: '#F0B45A', ink: '#E3E5E8' },
    caution: { bg: 'rgba(245, 134, 122, 0.13)', border: 'rgba(245, 134, 122, 0.28)', title: '#FA9E94', icon: '#F5867A', ink: '#E3E5E8' },
  },
  mono: {
    note: { bg: null, border: '#B8B5AA', title: '#141413', icon: '#3D3D3A', ink: '#141413' },
    tip: { bg: null, border: '#B8B5AA', title: '#141413', icon: '#3D3D3A', ink: '#141413' },
    important: { bg: null, border: '#8F8D84', title: '#141413', icon: '#262624', ink: '#141413' },
    warning: { bg: null, border: '#8F8D84', title: '#141413', icon: '#262624', ink: '#141413' },
    caution: { bg: null, border: '#504E49', title: '#141413', icon: '#141413', ink: '#141413' },
  },
}
export const alertTone = (kind: AlertKind, look: Look): AlertTone => alertPalettes[look][kind]
// Natural Icy-style dual-layer watercolor highlighter tokens (high-contrast amber wash in dark mode, ink-saving
// warm-neutral whisper tint + underline rule in Minimal Print).
export type HighlightTone = { base: string; wash: string; edge: string; editorBg: string; monoRule?: string }
export const highlightPalettes: Record<Look, HighlightTone> = {
  light: { base: 'rgba(255, 224, 102, 0.34)', wash: 'rgba(252, 206, 68, 0.62)', edge: 'rgba(246, 190, 48, 0.44)',
    editorBg: 'rgba(250, 212, 82, 0.42)' },
  kami: { base: 'rgba(243, 215, 118, 0.36)', wash: 'rgba(235, 196, 82, 0.62)', edge: 'rgba(222, 178, 62, 0.42)',
    editorBg: 'rgba(238, 204, 96, 0.42)' },
  dark: { base: 'rgba(235, 184, 66, 0.20)', wash: 'rgba(235, 184, 66, 0.36)', edge: 'rgba(242, 198, 92, 0.28)',
    editorBg: 'rgba(235, 184, 66, 0.30)' },
  mono: { base: '#F2F1EC', wash: '#E4E2D8', edge: '#B8B5AA', editorBg: '#E8E6DC', monoRule: '#8F8D84' },
}
export const highlightTone = (look: Look): HighlightTone => highlightPalettes[look]
// The five print templates every export (PDF, PNG image/cards, printable HTML) can wear.
export type TemplateId = 'editorial' | 'tech' | 'social' | 'minimal' | 'report'
export const templateIds: TemplateId[] = ['editorial', 'tech', 'social', 'minimal', 'report']
export type ExportFontMode = 'template' | 'editor'
export type EditorialGround = 'parchment' | 'white'
export type SocialPaletteId = 'parchment' | 'ink' | 'pine' | 'teal' | 'olive' | 'espresso' | 'crimson' | 'char'
export type SocialLayout = 'long' | 'cards'
export const socialPaletteIds: SocialPaletteId[] = ['parchment', 'ink', 'pine', 'teal', 'olive', 'espresso', 'crimson', 'char']
export const isSocialPalette = (value: unknown): value is SocialPaletteId => socialPaletteIds.includes(value as SocialPaletteId)
export type SocialPalette = { zh: string; en: string; paper: string; surface: string; ink: string; muted: string
  rule: string; accent: string }
// Curated high-contrast gallery card palettes inspired by Kami; every ink/paper and ink/surface pair exceeds 8.8:1.
export const socialPalettes: Record<SocialPaletteId, SocialPalette> = {
  parchment: { zh: '和纸', en: 'Parchment', paper: '#F5F4ED', surface: '#FAF9F5', ink: '#141413', muted: '#504E49',
    rule: '#E8E6DC', accent: '#1B365D' },
  ink: { zh: '夜墨', en: 'Ink', paper: '#141B29', surface: '#1C2538', ink: '#F2EFE9', muted: '#B4BCC8',
    rule: '#2D3A52', accent: '#93B4E0' },
  pine: { zh: '松烟', en: 'Pine', paper: '#14231D', surface: '#1C3028', ink: '#F2F0E8', muted: '#B2C0B6',
    rule: '#2C4339', accent: '#A9CEB6' },
  teal: { zh: '青瓷', en: 'Teal', paper: '#112529', surface: '#183238', ink: '#F2F1EB', muted: '#AFC2C4',
    rule: '#27464D', accent: '#93CFD6' },
  olive: { zh: '苔青', en: 'Olive', paper: '#232619', surface: '#2E3221', ink: '#F4F2E8', muted: '#C0C0AE',
    rule: '#414630', accent: '#CFD29D' },
  espresso: { zh: '深焙', en: 'Espresso', paper: '#241914', surface: '#31231C', ink: '#F5EFE6', muted: '#C7B8AC',
    rule: '#47352C', accent: '#E0B995' },
  crimson: { zh: '朱砂', en: 'Crimson', paper: '#2B1317', surface: '#3A1B20', ink: '#F7F0EA', muted: '#CFAFB2',
    rule: '#522930', accent: '#EBA8AA' },
  char: { zh: '玄炭', en: 'Char', paper: '#1B1A18', surface: '#252420', ink: '#F4F3EC', muted: '#B5B2A8',
    rule: '#393731', accent: '#D5C39A' },
}
export type Template = { id: TemplateId; zh: string; en: string; aboutZh: string; aboutEn: string; swatch: Swatch
  // Optional outer frame tint for miniatures or custom previews.
  frame?: string }
export const templates: Record<TemplateId, Template> = {
  editorial: { id: 'editorial', zh: '纸墨长文', en: 'Editorial',
    aboutZh: '书页版式：温润和纸底、500 字重衬线层级、三线表、编号目录与元数据刊头。',
    aboutEn: 'Book-like essays: Kami warm parchment, 500-weight serif headings, booktabs tables and a numbered TOC.',
    swatch: { paper: '#F5F4ED', ink: '#141413', rule: '#E8E6DC', accent: '#1B365D', tint: '#FAF9F5', serif: true } },
  tech: { id: 'tech', zh: '技术文档', en: 'Tech Spec',
    aboutZh: '清爽白纸与紧凑 1.45 工程层级：三线斑马表、平铺象牙代码块与柔蓝标签。',
    aboutEn: 'Crisp white sheet with a dense 1.45 hierarchy, ivory zebra tables, flat ivory code and quiet tags.',
    swatch: { paper: '#FFFFFF', ink: '#141413', rule: '#E8E6DC', accent: '#1B365D', tint: '#FAF9F5', serif: false } },
  social: { id: 'social', zh: '社媒卡片', en: 'Social Card',
    aboutZh: '现代平铺画廊卡片：八色高对比纸面、留白边距与底部细线，支持长图与 3:4 分页卡片。',
    aboutEn: 'Modern flat gallery cards with 8 high-contrast paper palettes, supporting long images and 3:4 cards.',
    swatch: { paper: '#F5F4ED', ink: '#141413', rule: '#E8E6DC', accent: '#1B365D', tint: '#FAF9F5', serif: true } },
  minimal: { id: 'minimal', zh: '极简打印', en: 'Minimal Print',
    aboutZh: '省墨纯白纸面、近黑正文与暖灰三线表，零底色填充，适合直接打印。',
    aboutEn: 'Ink-saving pure white paper, near-black ink, warm booktabs hairlines and zero background fills.',
    swatch: { paper: '#FFFFFF', ink: '#141413', rule: '#D9D7CE', accent: '#141413', tint: '#FFFFFF', serif: false } },
  report: { id: 'report', zh: '专刊报告', en: 'Report',
    aboutZh: '由元数据生成独立封面页、独立编号目录页与清晰章节分页，适合白皮书与报告。',
    aboutEn: 'Dedicated cover page from front matter, standalone numbered TOC page and clean chapter page breaks.',
    swatch: { paper: '#F5F4ED', ink: '#141413', rule: '#E8E6DC', accent: '#1B365D', tint: '#FAF9F5', serif: true } } }
export const isTemplate = (value: unknown): value is TemplateId => templateIds.includes(value as TemplateId)
