import { randomUUID } from 'crypto'
import { mkdir, readFile, readdir, rmdir, unlink, writeFile } from 'fs/promises'
import { join, resolve } from 'path'
import process from 'process'
import { expect, open, test } from 'nsh/test'
import { log, logPath, logged, named, setLogging } from '../src/log'

const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms))
async function inFolder(body: (root: string) => Promise<void>) {
  const root = resolve(`.typedown-log-${randomUUID()}`)
  await mkdir(root, { mode: 0o700 })
  try { await body(root) } finally { await setLogging(false, root)
    for (const name of await readdir(root)) await unlink(join(root, name))
    await rmdir(root) }
}
const written = async (root: string) => { await pause(80); await logged()
  return readFile(logPath(root), 'utf8').then(text => text.trimEnd().split('\n'), () => [] as string[]) }

test('nothing is written until the log is turned on, and then each line has its time and goes on after the last', () =>
  inFolder(async root => {
    log('command', 'bold'); console.warn('unheard')
    expect([await written(root), await readdir(root)]).toEqual([[], []])
    await writeFile(logPath(root), '2026-01-01 00:00:00.000  earlier\n')
    await setLogging(true, root)
    log('command', 'bold'); log('open', named('C:\\Users\\someone\\Notes\\周报.md'), named('/home/someone/notes/'))
    const lines = await written(root)
    expect(lines.map(line => line.replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}  /, '')))
      .toEqual(['earlier', `log on  platform ${process.platform}`, 'command  bold', 'open  周报.md  notes'])
    // A file is named without the folders it lies in.
    expect(lines.join('\n')).not.toMatch(/someone|Users|home/)
    // What goes wrong anywhere is in the trail with where it came from, and an object as it reads.
    console.warn(Error('disk full'), { code: 'ENOSPC' })
    const after = await written(root)
    expect([after.length > lines.length, after.join('\n').includes('warn  Error: disk full'),
      after.join('\n').includes('{"code":"ENOSPC"}')]).toEqual([true, true, true])
    // Turned off, what was said is on disk and nothing more is added.
    await setLogging(false, root)
    log('command', 'italic')
    expect((await written(root)).join('\n')).not.toContain('italic')
  }))

test('only the latest part of a long trail is kept', () => inFolder(async root => {
  await setLogging(true, root)
  for (let i = 0; i < 4000; i++) log('line', String(i).padStart(6, '0'), 'x'.repeat(120))
  const lines = await written(root), size = lines.join('\n').length
  expect([size <= 256 * 1024, size > 128 * 1024, lines.at(-1)?.includes('003999'), lines[0].includes('000000')])
    .toEqual([true, true, true, false])
  // One line is never longer than a screenful of a stack.
  log('long', 'y'.repeat(9000))
  expect((await written(root)).at(-1)!.length).toBe(4000)
}))

test('the log is a switch under Diagnostics, off at first, with a way to its file once it is on', async () => {
  const app = await open('../App.tsx', { platform: 'windows', width: 1090, height: 900, locale: 'zh-CN' })
  await app.waitFor('id:shell')
  await app.press('id:do-settings'); await app.waitFor('id:log')
  expect([app.accessibility('id:log')?.checked, app.shows('id:log-reveal'), app.texts().includes('诊断'),
    app.texts().includes('只写在这台电脑上，不含文稿内容。')]).toEqual(['false', false, true, true])
  await app.press('id:log')
  await app.waitUntil(() => JSON.parse(app.storage().preferences ?? '{}').log === true)
  expect(app.accessibility('id:log')?.checked).toBe('true')
})
