// One long run through everything that changes the page.
// `check` runs it on the simulated desktop and `native` on the system's own.
import { readFile, writeFile } from 'fs/promises'
import { join, resolve } from 'path'
import { expect, test } from 'nsh/test'
import { inFolder, launch, openPath, solidPng, source } from './kit'

test('themes, views, sidebars and documents change many times over while cards are edited, and nothing breaks', () =>
  inFolder(async root => {
    const names = ['sample.en.md', 'README_CN.md', 'AGENTS.md'], from = ['docs/sample.en.md', 'README_CN.md', 'AGENTS.md']
    // The pictures of the copies are one local picture; those from the web stay off, so nothing waits on the network.
    await writeFile(join(root, 'pic.png'), solidPng(320, 180))
    for (const [i, name] of names.entries()) await writeFile(join(root, name), (await readFile(resolve(from[i]), 'utf8'))
      .replace(/src="(?:docs|resources)\/[^"]+"/g, 'src="pic.png"'))
    const app = await launch({ storage: { preferences: JSON.stringify({ remoteImages: false }) } })
    for (const name of names) {
      await openPath(app, join(root, name))
      await app.waitUntil(() => app.accessibility('id:doc-title')?.label === name)
    }
    await app.waitUntil(() => app.texts().includes('产品边界'))
    async function theme(id: string) {
      await app.keyboard.press('mod+,')
      await app.waitFor('id:preferences')
      await app.press('id:prefs-appearance')
      await app.press('id:theme-' + id)
      await app.keyboard.press('escape')
      await app.waitFor('id:preferences', { state: 'gone' })
    }
    for (let round = 0; round < 2; round++) {
      for (const id of ['light', 'kami', 'dark', 'system', 'light']) {
        await theme(id)
        await app.keyboard.press('mod+/')
        await app.waitFor('id:source')
        await app.keyboard.press('mod+/')
        await app.waitFor('id:rich')
        await app.keyboard.press('ctrl+tab')
        await app.wait(30)
      }
      for (const keys of ['mod+shift+l', 'mod+shift+o', 'mod+shift+l', 'mod+shift+o']) await app.keyboard.press(keys)
      await app.waitFor('id:side')
      await app.waitFor('id:outline-rail')
    }
    // More documents than stay awake: the first ones rest and wake again with their words.
    for (const i of [1, 2, 3, 4]) {
      const name = names[i % 3]
      await openPath(app, join(root, name))
      await app.waitUntil(() => app.accessibility('id:doc-title')?.label === name)
    }
    await app.keyboard.press('mod+n')
    await app.type('id:rich', 'Spare')
    await app.keyboard.press('mod+n')
    await openPath(app, join(root, 'sample.en.md'))
    await app.waitFor('id:diagram-view')
    // Each kind of card is edited in the document that just woke up.
    await app.press('id:diagram-view >> nth=0')
    await app.waitFor('id:diagram-input')
    await app.type('id:diagram-input', '\n D --> E[Rest]')
    await app.keyboard.press('escape')
    await app.waitFor('id:diagram-input', { state: 'gone' })
    await app.press('id:math-view')
    await app.waitFor('id:math-input')
    await app.type('id:math-input', ' + 1')
    await app.keyboard.press('escape')
    await app.waitFor('id:math-input', { state: 'gone' })
    await app.press('id:note-text', { position: { x: 6, y: 8 } })
    await app.waitFor('id:note-input')
    await app.type('id:note-input', ' Again.')
    await app.keyboard.press('escape')
    await app.waitFor('id:note-input', { state: 'gone' })
    // A word typed in the code, with its colors drawn again around it.
    await app.keyboard.press('mod+f')
    await app.type('id:query', 'radius in metres')
    await app.waitFor('text:1/1')
    await app.keyboard.press('escape')
    await app.waitFor('id:query', { state: 'gone' })
    await app.keyboard.press('right')
    await app.keyboard.press('q')
    await theme('kami')
    await theme('dark')
    const text = await source(app)
    for (const part of ['D --> E[Rest]', 'A_2}\\right) + 1', 'around the shore. Again.', 'def area(r: float)'])
      expect(text).toContain(part)
    expect(text).toContain('# radius in metresq\n')
    await app.keyboard.press('mod+/')
    await app.waitFor('id:rich')
    await theme('light')
    await openPath(app, join(root, 'README_CN.md'))
    await app.waitFor('id:html-table')
    expect(app.texts().some(s => s.includes('和纸・印刷'))).toBe(true)
  }), 240000)
