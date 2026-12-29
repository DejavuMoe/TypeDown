// On-demand Tier 3 documentation screenshot runner (`mise run shots`).
// Renders every README & user-manual screenshot offscreen through the real native GPUI host against
// isolated sample notes, leaving real user APPDATA and Windows file associations completely untouched.
import { mkdir, readFile, writeFile } from 'fs/promises'
import { join, resolve } from 'path'
import { expect, open, test } from 'nsh/test'
import { readPng } from '../src/pdf'
import { inFolder, type App } from '../tests/kit'

const OUT = resolve('docs')
const LAKE_ZH = `# 湖水与纸

> 好的排印象一汪湖水：看不见水，只看见光。

## 一、墨与纸

正文用 **衬线标题** 与 *安静的正文*，行内公式 $E = mc^2$ 与脚注[^1]并排。

| 元素 | 取值 | 备注 |
| --- | :---: | :---: |
| 纸色 | \`#F5F4ED\` | 温润和纸 |
| 墨色 | \`#141413\` | 深墨 |
| 强调 | \`#1B365D\` | 墨蓝 |

\`\`\`ts
export function ink(paper: string): string {
  // 和纸上用深墨，深色纸上用浅灰
  return paper === '#F5F4ED' ? '#141413' : '#E3E5E8'
}
\`\`\`

## 二、留白

合适的行宽与字距让长文在屏幕与纸页上都同样从容。

[^1]: 暖纸、炭墨与和纸・印刷共享同一套语义色彩。
`
const LAKE_EN = `# Lake and Paper

> Good typography reads like still water: you see the light, never the glass.

## 1. Ink and Paper

Calm body copy pairs with **editorial headings**, inline math $E = mc^2$, and real footnotes[^1].

| Token | Value | Note |
| --- | :---: | :---: |
| Paper | \`#F5F4ED\` | Warm parchment |
| Ink | \`#141413\` | Deep charcoal |
| Accent | \`#1B365D\` | Editorial blue |

\`\`\`ts
export function ink(paper: string): string {
  // Deep charcoal on paper, calm silver on dark ground
  return paper === '#F5F4ED' ? '#141413' : '#E3E5E8'
}
\`\`\`

## 2. Breathing Room

Balanced measure and line height keep long notes readable on screen and on paper.

[^1]: Warm Paper, Charcoal Ink and Kami Editorial share one semantic token set.
`
const OBSERVE_ZH = `---
title: 湖边观测记录
date: 2026-12-01
tags: [湖泊, 观测] # 两个标签
draft: false
---

# 湖边观测记录

<div align="center">
<img src="icon.png" width="56" alt="TypeDown">
<h3>TypeDown 原生渲染的 HTML</h3>
</div>

<details>
<summary>展开观测细节</summary>

在三个观测点分别记录了水温与水深数据。

</details>

\`\`\`python
levels = {"east": 3.2, "south": 5.7}
print(max(levels.values()))
\`\`\`
`

async function shot(app: App, name: string, waitMs = 280) {
  await app.wait(waitMs)
  const png = await app.screenshot()
  expect(png.length).toBeGreaterThan(8000)
  const info = readPng(png)
  expect([info.width >= 1000, info.height >= 700]).toEqual([true, true])
  await writeFile(join(OUT, name), png)
}

async function openApp(options: {
  locale?: string
  appearance?: 'light' | 'dark' | 'kami'
  language?: 'zh' | 'en'
  showFiles?: boolean
  showOutline?: boolean
  frame?: 'native' | 'custom'
  folder?: string
  paths?: string[]
  active?: string
}) {
  const preferences: Record<string, unknown> = {
    appearance: options.appearance ?? 'light',
    language: options.language ?? 'zh',
    showFiles: options.showFiles ?? true,
    showOutline: options.showOutline ?? true,
  }
  const storage: Record<string, string> = {
    preferences: JSON.stringify(preferences),
    frame: options.frame ?? 'native',
  }
  if (options.folder || options.paths) {
    storage.workspace = JSON.stringify({
      folder: options.folder ?? '',
      folders: options.folder ? [options.folder] : [],
      paths: options.paths ?? [],
      active: options.active ?? options.paths?.[0] ?? '',
    })
  }
  const locale = options.locale ?? (options.language === 'en' ? 'en-US' : 'zh-CN')
  const app = await open('../App.tsx', {
    platform: 'windows',
    width: 1090,
    height: 750,
    locale,
    localeSettings: { languages: [locale] },
    colorScheme: options.appearance === 'dark' ? 'dark' : 'light',
    reducedMotion: true,
    storage,
  })
  await app.waitFor('id:shell')
  await app.wait(220)
  return app
}

test('refresh all documentation screenshots from isolated sample notes', () =>
  inFolder(async root => {
    const sampleZh = await readFile(join(OUT, 'sample.md'), 'utf8')
    const sampleEn = await readFile(join(OUT, 'sample.en.md'), 'utf8')
    const iconBytes = await readFile(resolve('resources/icon.png'))
    const folder = join(root, '湖边笔记')
    const notes = join(folder, '笔记')
    const drafts = join(notes, '草稿')
    await mkdir(drafts, { recursive: true })
    const fSampleZh = join(folder, '雨后的湖面.md')
    const fSampleEn = join(folder, 'The Lake After Rain.md')
    const fLakeZh = join(folder, '湖水与纸.md')
    const fLakeEn = join(folder, 'Lake and Paper.md')
    const fObserve = join(notes, '观测记录.md')
    await Promise.all([
      writeFile(fSampleZh, sampleZh),
      writeFile(fSampleEn, sampleEn),
      writeFile(fLakeZh, LAKE_ZH),
      writeFile(fLakeEn, LAKE_EN),
      writeFile(fObserve, OBSERVE_ZH),
      writeFile(join(notes, 'icon.png'), iconBytes),
      writeFile(join(drafts, '草稿.md'), '# 草稿\n\n待整理。'),
    ])

    // 1) Main light, dark, kami & hero shots (ZH & EN).
    {
      const app = await openApp({ appearance: 'light', language: 'zh', paths: [fSampleZh] })
      await app.waitFor('id:heading-0')
      await shot(app, 'typedown.png', 500)
      await app.press('id:do-sidebar')
      await app.press('id:do-outline')
      await app.waitFor('id:side', { state: 'gone' })
      await app.waitFor('id:outline-rail', { state: 'gone' })
      await shot(app, 'hero-zh.png', 400)
    }
    {
      const app = await openApp({ appearance: 'light', language: 'en', showFiles: false, showOutline: false, paths: [fSampleEn] })
      await app.waitFor('id:rich')
      await shot(app, 'hero-en.png', 500)
    }
    {
      const app = await openApp({ appearance: 'dark', language: 'zh', folder, paths: [fSampleZh] })
      await app.waitFor('id:file-雨后的湖面.md')
      await shot(app, 'dark.png', 500)
      await app.press('id:do-sidebar')
      await app.press('id:do-outline')
      await app.waitFor('id:side', { state: 'gone' })
      await app.waitFor('id:outline-rail', { state: 'gone' })
      await shot(app, 'showcase-dark-zh.png', 400)
    }
    {
      const app = await openApp({ appearance: 'dark', language: 'en', showFiles: false, showOutline: false, paths: [fSampleEn] })
      await app.waitFor('id:rich')
      await shot(app, 'showcase-dark-en.png', 500)
    }
    {
      const app = await openApp({ appearance: 'kami', language: 'zh', folder, paths: [fSampleZh] })
      await app.waitFor('id:file-雨后的湖面.md')
      await shot(app, 'kami.png', 500)
      await app.press('id:do-sidebar')
      await app.press('id:do-outline')
      await app.waitFor('id:side', { state: 'gone' })
      await app.waitFor('id:outline-rail', { state: 'gone' })
      await shot(app, 'showcase-kami-zh.png', 400)
    }
    {
      const app = await openApp({ appearance: 'kami', language: 'en', showFiles: false, showOutline: false, paths: [fSampleEn] })
      await app.waitFor('id:rich')
      await shot(app, 'showcase-kami-en.png', 500)
    }

    // 2) Frameless custom window shots (ZH & EN).
    {
      const app = await openApp({ appearance: 'light', language: 'zh', frame: 'custom', folder, paths: [fLakeZh] })
      await app.waitFor('id:window-close')
      await shot(app, 'frameless-zh.png', 450)
    }
    {
      const app = await openApp({ appearance: 'light', language: 'en', frame: 'custom', folder, paths: [fLakeEn] })
      await app.waitFor('id:window-close')
      await shot(app, 'frameless-en.png', 450)
    }

    // 3) Preferences (General & Appearance theme gallery), Menu, Export Sheet, Files+HTML+FrontMatter, Slash & Confirm.
    {
      const app = await openApp({ appearance: 'light', language: 'zh', folder, paths: [fLakeZh] })
      await app.waitFor('id:file-湖水与纸.md')
      await app.press('id:do-settings')
      await app.waitFor('id:preferences')
      await shot(app, 'settings.png', 350)
      await app.press('id:prefs-appearance')
      await app.waitFor('id:theme-kami')
      await shot(app, 'themes.png', 350)
      await app.keyboard.press('escape')
      await app.waitFor('id:preferences', { state: 'gone' })

      // Export template sheet with parameter summary and Export Settings link.
      await app.press('id:menu')
      await app.waitFor('id:paper-menu')
      await app.press('id:menu-tab-file')
      await app.waitFor('id:menu-exportPdf')
      await app.press('id:menu-exportPdf')
      await app.waitFor('id:export-sheet')
      await shot(app, 'export-sheet.png', 350)
      await app.keyboard.press('escape')
      await app.waitFor('id:export-sheet', { state: 'gone' })

      // Main menu View tab.
      await app.press('id:do-sidebar')
      await app.waitFor('id:side', { state: 'gone' })
      await app.press('id:menu')
      await app.waitFor('id:paper-menu')
      await app.press('id:menu-tab-view')
      await app.waitFor('id:menu-reading')
      await shot(app, 'menu.png', 350)
      await app.keyboard.press('escape')
      await app.waitFor('id:paper-menu', { state: 'gone' })
      await app.press('id:do-sidebar')
      await app.waitFor('id:side')

      // Files tree with YAML front matter and safe HTML block.
      await app.press('id:file-笔记')
      await app.waitFor('id:file-观测记录.md')
      await app.press('id:file-观测记录.md')
      await app.waitFor('id:html-card')
      await shot(app, 'files.png', 450)

      // Slash command menu.
      await app.keyboard.press('mod+n')
      await app.waitFor('id:rich')
      await app.type('id:rich', '# Lake and Paper')
      await app.keyboard.press('enter')
      await app.type('id:rich', 'A short note.')
      await app.keyboard.press('enter')
      await app.type('id:rich', '/')
      await app.waitFor('id:slash-menu')
      await shot(app, 'slash.png', 350)
      await app.keyboard.press('escape')
      await app.waitFor('id:slash-menu', { state: 'gone' })

      // Unsaved confirm sheet.
      await app.keyboard.press('mod+w')
      await app.waitFor('id:confirm-title')
      await shot(app, 'confirm.png', 350)
      await app.press('id:confirm-discard')
    }

    // 4) Rich in-place Mermaid diagram editing shots (ZH & EN).
    {
      const app = await openApp({ appearance: 'light', language: 'zh', folder, paths: [fSampleZh] })
      await app.waitFor('id:heading-2')
      await app.press('id:heading-2')
      await app.waitFor('label:时序图', { timeout: 15000 })
      await app.press('label:时序图')
      await app.waitFor('id:diagram-input')
      await shot(app, 'rich-blocks.png', 450)
      await app.press('id:do-sidebar')
      await app.press('id:do-outline')
      await app.waitFor('id:side', { state: 'gone' })
      await app.waitFor('id:outline-rail', { state: 'gone' })
      await shot(app, 'showcase-rich-zh.png', 400)
    }
    {
      const app = await openApp({ appearance: 'light', language: 'en', folder, paths: [fSampleEn] })
      await app.waitFor('id:heading-2')
      await app.press('id:heading-2')
      await app.waitFor('label:Sequence', { timeout: 15000 })
      await app.press('label:Sequence')
      await app.waitFor('id:diagram-input')
      await app.press('id:do-sidebar')
      await app.press('id:do-outline')
      await app.waitFor('id:side', { state: 'gone' })
      await app.waitFor('id:outline-rail', { state: 'gone' })
      await shot(app, 'showcase-rich-en.png', 450)
    }

    // 5) Export raster renders (Editorial PDF page 1 at 216 DPI & Social Card 2x long image) via native OffscreenCanvas.
    {
      const app = await open('./shots-export.tsx', { width: 400, height: 240, locale: 'zh-CN', localeSettings: { languages: ['zh-CN'] } })
      await app.type('id:out', OUT)
      await app.press('id:run')
      const state = () => app.texts().find(text => /^(?:done|error)/.test(text)) ?? ''
      await app.waitUntil(() => /^(?:done|error)/.test(state()), { timeout: 60000 })
      expect(state()).toBe('done')
    }
  }), 300000)
