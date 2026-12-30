import { readFile } from 'fs/promises'; import { resolve } from 'path'
import { colorScheme, token } from 'nsh'
import { expect, test } from 'nsh/test'
import { bodyFont, configure, headingFont, look, loadPreferences, prefs } from '../src/commands'
import { diagramPalettes, formula, loadPele, renderMermaidSvg } from '../src/diagram'
import { codeColors, codeInk, createHighlighter, kamiColors, monoColors } from '../src/highlight'
import { renderMathSvg } from '../src/math'
import { rowActionsBg } from '../src/panels'
import { isSocialPalette, isTemplate, looking, looks, palettes, paperOf, schemeOf, socialPaletteIds,
  socialPalettes, swatches, templateIds, templates, themeOf, type Appearance } from '../src/themes'
import { BODY, MONO, SERIF, canvasFontList, cleanFont, fontFor, fontPresets, monoStackFor, presetOf, sansStackFor,
  serifStackFor, systemStackFor } from '../src/fonts'

const channel = (hex: string, at: number) => { const v = parseInt(hex.slice(at, at + 2), 16) / 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const luminance = (hex: string) => 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5)
const contrast = (a: string, b: string) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05) }
const rgb = (value: string) => value.slice(0, 7).toLowerCase()

test('Warm Paper and Charcoal Ink are the themes nsh.json is built with, and Kami Editorial has the same tokens', async () => {
  const built = JSON.parse(await readFile(resolve('nsh.json'), 'utf8')).theme.cssVars
  expect(palettes.light).toEqual(built.light)
  expect(palettes.dark).toEqual(built.dark)
  expect(Object.keys(palettes.kami).sort()).toEqual(Object.keys(palettes.light).sort())
  // The signature colors of the Kami paper: harmonized warm parchment, deep ink, ink-blue, sand rules (#118).
  expect(palettes.kami).toMatchObject({ background: '#F5F4ED', foreground: '#141413', primary: '#1B365D',
    border: '#E8E6DC', ring: '#1B365D' })
  expect(themeOf('kami').cssVars.light).toEqual(palettes.kami)
  expect(themeOf('light').cssVars.light).toEqual(palettes.light)
  expect(themeOf('kami').cssVars.dark).toEqual(palettes.dark)
  expect(themeOf('light', { sans: BODY, mono: MONO }).cssVars.theme).toEqual({ radius: '0.5rem', 'font-sans': BODY,
    'font-mono': MONO })
})

test('faces: no list names a Song bitmap face, headings follow the body, and a typed list is cleaned', async () => {
  for (const list of [BODY, MONO, SERIF]) expect(/songti|simsun|宋体|pmingliu|mingliu|batang/i.test(list)).toBe(false)
  // #117/#165: SERIF prioritizes host OS + locale lining-figure serifs (zero Georgia oldstyle figures) and passes cleanFont intact.
  expect(/georgia/i.test(SERIF)).toBe(false)
  expect(SERIF).toBe(serifStackFor())
  expect(cleanFont(SERIF)).toBe(SERIF)
  for (const kind of ['ui', 'body'] as const) {
    const preset = fontPresets[kind].find(p => p.id === 'serif')!
    expect(/georgia/i.test(preset.noteZh + preset.noteEn)).toBe(false)
  }
  for (const file of ['src/pages.ts', 'src/export.ts', 'src/shell.tsx', 'src/themes.ts'])
    expect(/songti|simsun/i.test(await readFile(resolve(file), 'utf8'))).toBe(false)
  expect(BODY).toBe(sansStackFor())
  expect(MONO).toBe(monoStackFor())
  expect([fontFor('body', {}), fontFor('body', { bodyFont: 'Lora, serif' })]).toEqual([BODY, 'Lora, serif'])
  expect([headingFont(), bodyFont()]).toEqual([bodyFont(), bodyFont()])
  expect(fontFor('mono', { monoFont: '  ' })).toBe(MONO)
  expect(cleanFont('Lora; color: red}, SimSun, "Noto Serif SC", serif')).toBe('Lora color red, "Noto Serif SC", serif')
  expect([cleanFont('宋体'), cleanFont(42), cleanFont('x'.repeat(400))]).toEqual(['', '', ''])
  expect([presetOf('body', ''), presetOf('body', 'serif'), presetOf('body', SERIF), presetOf('body', 'Lora')]).toEqual([
    'default', 'serif', 'serif', 'custom'])
  configure({ bodyFont: 'Lora, serif', monoFont: 'SimSun' })
  expect([prefs().bodyFont, prefs().monoFont, headingFont()]).toEqual(['Lora, serif', '', 'Lora, serif'])
  expect('headingFont' in prefs()).toBe(false)
  // A preset chosen after it stores a semantic preset ID and leaves the typed custom list where Custom finds it again.
  configure({ bodyFont: 'serif' })
  expect(prefs().bodyFont).toBe('serif')
  configure({ bodyFont: '' })
  expect([prefs().bodyFont, prefs().ownBody, prefs().ownMono]).toEqual(['', 'Lora, serif', ''])
  configure({ bodyFont: '', monoFont: '', ownBody: '' })
})

test('#64/#100/#165 fontFor appends OS+locale fallbacks for portable custom fonts and canvasFontList normalizes per OS & locale', () => {
  // Single custom family without a generic fallback gets safe OS+locale default fallback stack appended.
  expect(fontFor('body', { bodyFont: 'Fira Sans' })).toBe(`Fira Sans, ${BODY}`)
  expect(fontFor('mono', { monoFont: 'Fira Code' })).toBe(`Fira Code, ${MONO}`)
  expect(fontFor('body', { bodyFont: 'system' }, 'windows', 'ko')).toBe(systemStackFor('body', 'windows', 'ko'))
  // Explicit generic family keeps the user's stack verbatim.
  expect(fontFor('body', { bodyFont: 'Lora, serif' })).toBe('Lora, serif')
  expect(fontFor('mono', { monoFont: '"IBM Plex Mono", monospace' })).toBe('"IBM Plex Mono", monospace')
  // canvasFontList quotes multi-word families, expands system-ui/ui-monospace per OS & locale, keeps -apple-system, and omits Linux emoji.
  const win = canvasFontList('Source Han Sans SC, system-ui, sans-serif', 'windows', false, true, 'zh-Hans')
  expect(win).toContain('"Source Han Sans SC"')
  expect(win).toContain('"Segoe UI"')
  expect(win).toContain('"Microsoft YaHei UI"')
  expect(win).not.toContain('system-ui')
  const macStack = canvasFontList('Inter, -apple-system, BlinkMacSystemFont, ui-monospace', 'macos', true, true, 'ja')
  expect(macStack).toContain('-apple-system')
  expect(macStack).toContain('BlinkMacSystemFont')
  expect(macStack).toContain('"SF Mono"')
  expect(macStack).toContain('"Hiragino Sans"')
  expect(macStack).not.toContain('ui-monospace')
  const linux = canvasFontList('Noto Sans, sans-serif', 'linux', false, false, 'ko')
  expect(linux).toContain('"Noto Sans"')
  expect(linux).toContain('"Noto Sans CJK KR"')
  expect(linux).not.toContain('Emoji')
})

test('every paper keeps its text readable: ink, quiet ink, accent and buttons meet WCAG contrast', () => {
  for (const [name, p] of Object.entries(palettes)) {
    const pair = (fg: string, bg: string, least: number) =>
      expect([name, fg, bg, contrast(p[fg], p[bg]) >= least]).toEqual([name, fg, bg, true])
    pair('foreground', 'background', 7); pair('card-foreground', 'card', 7); pair('popover-foreground', 'popover', 7)
    pair('muted-foreground', 'background', 4.5); pair('muted-foreground', 'muted', 4.5)
    pair('muted-foreground', 'card', 4.5); pair('primary-foreground', 'primary', 4.5)
    pair('primary', 'background', 4.5); pair('sidebar-foreground', 'sidebar', 7); pair('accent-foreground', 'accent', 7)
    pair('warning', 'background', 3.5); pair('destructive', 'background', 3.5)
  }
})

test('the paper follows the appearance, the light paper System prefers, and the system’s own scheme', () => {
  const table: [Appearance, 'light' | 'kami', 'light' | 'dark', string][] = [
    ['light', 'kami', 'dark', 'light'], ['dark', 'kami', 'light', 'dark'], ['kami', 'light', 'dark', 'kami'],
    ['kami', 'light', 'light', 'kami'], ['system', 'light', 'light', 'light'], ['system', 'light', 'dark', 'dark'],
    ['system', 'kami', 'light', 'kami'], ['system', 'kami', 'dark', 'dark']]
  for (const [appearance, systemLight, scheme, expected] of table)
    expect([appearance, systemLight, scheme, looking(appearance, systemLight, scheme)])
      .toEqual([appearance, systemLight, scheme, expected])
  expect([schemeOf('kami'), schemeOf('light'), schemeOf('dark'), schemeOf('system')])
    .toEqual(['light', 'light', 'dark', 'system'])
  expect([paperOf('kami', 'light'), paperOf('system', 'kami'), paperOf('system', 'light'), paperOf('dark', 'kami')])
    .toEqual(['kami', 'kami', 'light', 'light'])
})

test('choosing a paper puts its tokens on the window, and gives the built ones back', () => {
  const background = () => rgb(token('background')), primary = () => rgb(token('primary'))
  configure({ appearance: 'light', systemLight: 'light' }, false)
  expect([look(), colorScheme(), background(), primary()]).toEqual(['light', 'light', '#faf9f5', '#3a62a8'])
  configure({ appearance: 'kami' }, false)
  expect([look(), colorScheme(), background(), primary(), rgb(token('foreground')), rgb(token('border'))])
    .toEqual(['kami', 'light', '#f5f4ed', '#1b365d', '#141413', '#e8e6dc'])
  configure({ appearance: 'dark' }, false)
  expect([look(), colorScheme(), background(), primary()]).toEqual(['dark', 'dark', '#16181c', '#8fb4e8'])
  // The theme of the light section is the Kami paper's while System prefers it, whatever the system shows.
  configure({ appearance: 'system', systemLight: 'kami' }, false)
  expect(look()).toBe(colorScheme() === 'dark' ? 'dark' : 'kami')
  expect(background()).toBe(colorScheme() === 'dark' ? '#16181c' : '#f5f4ed')
  configure({ appearance: 'system', systemLight: 'light' }, false)
  expect(look()).toBe(colorScheme() === 'dark' ? 'dark' : 'light')
  expect(background()).toBe(colorScheme() === 'dark' ? '#16181c' : '#faf9f5')
  // Choosing the paper in Preferences is stored, and the stored choice restores it.
  configure({ appearance: 'kami' })
  loadPreferences(JSON.stringify(prefs()))
  expect([prefs().appearance, look(), background()]).toEqual(['kami', 'kami', '#f5f4ed'])
  loadPreferences('{}')
  expect([prefs().appearance, background()]).toEqual(['system', colorScheme() === 'dark' ? '#16181c' : '#faf9f5'])
})

test('the sidebar action gradient ends in the row color on every paper', () => {
  const previous = prefs().appearance
  try {
    for (const [appearance, hover] of [['light', '#f1f0ea'], ['kami', '#edebe1'], ['dark', '#1a1c21']] as const) {
      configure({ appearance }, false)
      for (const live of [false, true]) {
        const hex = live ? rgb(palettes[appearance]['sidebar-accent']) : hover
        expect(rowActionsBg(live).backgroundImage.toLowerCase())
          .toBe(`linear-gradient(90deg, ${hex}00 0%, ${hex}e6 24%, ${hex}ff 44%)`)
      }
    }
  } finally { configure({ appearance: previous }, false) }
})

test('swatches show each paper as its own palette, and only the Kami paper is serif', () => {
  expect(looks).toEqual(['light', 'dark', 'kami', 'mono'])
  expect([swatches.light.paper, swatches.dark.paper, swatches.kami.paper]).toEqual(['#FAF9F5', '#16181C', '#F5F4ED'])
  expect(looks.filter(name => swatches[name].serif)).toEqual(['kami'])
  expect(swatches.kami.accent).toBe('#1B365D')
})

test('#118 Kami appearance palette harmonizes with parchment exports while staying decoupled from export templates and respecting fonts', () => {
  expect(palettes.kami).toMatchObject({
    background: '#F5F4ED', card: '#FAF9F5', popover: '#FAF9F5', foreground: '#141413',
    primary: '#1B365D', 'primary-foreground': '#FFFFFF', border: '#E8E6DC', input: '#DDD9CC',
    ring: '#1B365D', muted: '#ECEAE0', 'muted-foreground': '#5E5D57', secondary: '#EFECE3',
    'secondary-foreground': '#141413', accent: '#E6E3D7', 'accent-foreground': '#141413',
    sidebar: '#EFECE3', 'sidebar-foreground': '#353532', 'sidebar-primary': '#1B365D',
    'sidebar-primary-foreground': '#FFFFFF', 'sidebar-accent': '#E4E0D3',
    'sidebar-accent-foreground': '#141413', 'sidebar-border': '#E3E0D4', 'sidebar-ring': '#1B365D',
    destructive: '#B83A2E', folder: '#9E6E21', warning: '#9E5A14',
  })
  // Harmonized base tokens match built-in Editorial parchment swatch.
  expect([palettes.kami.background, palettes.kami.foreground, palettes.kami.primary, palettes.kami.border])
    .toEqual([templates.editorial.swatch.paper, templates.editorial.swatch.ink,
      templates.editorial.swatch.accent, templates.editorial.swatch.rule])
  // Switching Appearance to Kami neither mutates exportTemplate nor overrides Appearance → Fonts.
  try {
    configure({ appearance: 'light', exportTemplate: 'tech', bodyFont: 'Lora, serif' }, false)
    configure({ appearance: 'kami' }, false)
    expect([prefs().exportTemplate, bodyFont(), headingFont()]).toEqual(['tech', 'Lora, serif', 'Lora, serif'])
  } finally {
    configure({ appearance: 'system', exportTemplate: 'editorial', bodyFont: '', ownBody: '' }, false)
  }
})

test('diagrams, formulas and code take the Kami paper’s inks, and no look leaves a variable behind', async () => {
  await loadPele()
  const source = 'flowchart LR\n  A[开始] --> B{判断}\n  B -->|是| C[完成]'
  const drawn = Object.fromEntries(looks.map(name => [name, renderMermaidSvg(source, name, `k-${name}`)]))
  for (const name of looks) { const d = drawn[name]; expect(d.ok).toBe(true)
    if (d.ok) { expect(/var\(|<script|<foreignObject/.test(d.svg)).toBe(false)
      // Each paper's own ink is in its drawing, and no other paper's is.
      expect(d.svg.toUpperCase()).toContain(diagramPalettes[name]['--pele-fg'].toUpperCase())
      for (const other of looks.filter(x => x !== name && diagramPalettes[x]['--pele-fg'] !== diagramPalettes[name]['--pele-fg']))
        expect(d.svg.toUpperCase().includes(`"${diagramPalettes[other]['--pele-fg']}"`)).toBe(false) } }
  expect(diagramPalettes.kami['--pele-bg']).toBe('#F5F4ED')
  expect(diagramPalettes.kami['--pele-accent']).toBe('#1B365D')
  // A boolean is still the light or dark paper.
  const light = renderMermaidSvg(source, false, 'b-light'), dark = renderMermaidSvg(source, true, 'b-dark')
  expect([light.ok && light.svg.includes('#25282D'), dark.ok && dark.svg.includes('#E3E5E8')]).toEqual([true, true])
  // Formulas are set in the paper's ink.
  for (const [name, ink] of [['light', '#25282D'], ['dark', '#E3E5E8'], ['kami', '#141413'], ['mono', '#111111']] as const) {
    const m = formula('\\frac{a}{b}+\\sqrt{x}', false, name, 16)
    expect([name, m.ok && m.svg.toUpperCase().includes(ink)]).toEqual([name, true])
  }
  expect(renderMathSvg('x^2', true, { ink: '#141413' }).ok).toBe(true)
  // Code: Warm Paper and Charcoal Ink keep their two inks; Kami leans ink-blue; Minimal is gray only.
  expect([codeInk('keyword', 'light'), codeInk('keyword', 'dark'), codeInk('keyword', true), codeInk('keyword', false)])
    .toEqual([codeColors.keyword[0], codeColors.keyword[1], codeColors.keyword[1], codeColors.keyword[0]])
  expect(codeInk('function', 'kami')).toBe(kamiColors.function)
  expect(kamiColors.function).toBe('#1B365D')
  expect(Object.values(monoColors).every(c => /^#([0-9A-F]{2})\1\1$/.test(c))).toBe(true)
  const run = [{ pos: 0, text: 'let x = 1', language: 'js' }]
  let kami = false; const decorate = createHighlighter(Infinity, () => kami)
  const plain = decorate(run).map(d => d.attrs?.class)
  kami = true; const inked = decorate(run).map(d => d.attrs?.class)
  expect(plain[0]).toBe(`text-[${codeColors.keyword[0]}] dark:text-[${codeColors.keyword[1]}]`)
  expect(inked[0]).toBe(`text-[${kamiColors.keyword}] dark:text-[${codeColors.keyword[1]}]`)
})

test('#105 five templates, eight high-contrast social palettes (>= 8.8:1), zero bundled fonts, and Kami attribution', async () => {
  expect(templateIds).toEqual(['editorial', 'tech', 'social', 'minimal', 'report'])
  for (const id of templateIds) expect(isTemplate(id)).toBe(true)
  expect(isTemplate('unknown')).toBe(false)
  expect(Object.keys(templates)).toEqual(templateIds)
  expect(socialPaletteIds).toEqual(['parchment', 'ink', 'pine', 'teal', 'olive', 'espresso', 'crimson', 'char'])
  for (const id of socialPaletteIds) {
    expect(isSocialPalette(id)).toBe(true)
    const pal = socialPalettes[id]
    expect([id, 'ink/paper', contrast(pal.ink, pal.paper) >= 8.8]).toEqual([id, 'ink/paper', true])
    expect([id, 'ink/surface', contrast(pal.ink, pal.surface) >= 8.8]).toEqual([id, 'ink/surface', true])
    expect([id, 'muted/paper', contrast(pal.muted, pal.paper) >= 4.5]).toEqual([id, 'muted/paper', true])
    expect([id, 'accent/paper', contrast(pal.accent, pal.paper) >= 4.5]).toEqual([id, 'accent/paper', true])
  }
  expect(isSocialPalette('neon')).toBe(false)
  // Zero bundled personal-use fonts or Song bitmap faces anywhere in export/template code.
  for (const file of ['src/themes.ts', 'src/pages.ts', 'src/export.ts', 'src/templates.tsx', 'src/paper.tsx'])
    expect(/tsangerjinkai|songti|simsun/i.test(await readFile(resolve(file), 'utf8'))).toBe(false)
  // THIRD_PARTY_NOTICES.md credits Kami by exact project name with MIT license and repo URL.
  const notices = await readFile(resolve('THIRD_PARTY_NOTICES.md'), 'utf8')
  expect(notices).toContain('## Kami')
  expect(notices).toContain('https://github.com/tw93/Kami')
  expect(notices).toContain('MIT License')
  expect(notices).not.toContain('## tw93/Kami')
})
