// What the tests share: folders of their own on the disk, and the steps of a person in the app.
import { randomUUID } from 'crypto'
import { lstat, mkdir, readdir, rmdir, unlink, writeFile } from 'fs/promises'
import { basename, dirname, join, resolve } from 'path'
import { open } from 'nsh/test'
import { deflateSync } from 'zlib'

const OWN = '.typedown-test-'
// A folder beside the project, with a name no other test has. `files` are written into it first.
export async function makeFolder(files: Record<string, string | Uint8Array> = {}) {
  const root = resolve(OWN + randomUUID())
  await mkdir(root, { mode: 0o700 })
  for (const [name, data] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true })
    await writeFile(join(root, name), data)
  }
  return root
}
// A file, or a folder with all in it, the way the tests' own bin takes it.
export async function remove(path: string): Promise<void> {
  if (!(await lstat(path)).isDirectory()) return unlink(path)
  for (const name of await readdir(path)) await remove(join(path, name))
  await rmdir(path)
}
// Removes one that `makeFolder` made, and nothing else.
export async function removeFolder(root: string) {
  if (dirname(root) !== resolve('.') || !basename(root).startsWith(OWN)) throw Error('Not a folder of a test: ' + root)
  await remove(root)
}
// A folder for one test, removed when it ends however it ends.
type Body = (root: string) => Promise<void>
export async function inFolder(...[first, second]: [Body] | [Record<string, string | Uint8Array>, Body]) {
  const [files, body] = second ? [first as Record<string, string>, second] : [{}, first as Body]
  const root = await makeFolder(files)
  try { await body(root) } finally { await removeFolder(root) }
}

// Without --target this requests the simulated desktop. A native --target
// uses its own OS, regardless of the desktop platform chosen here.
// The window opens once its chrome is known, a moment after the app starts, so a test waits for the shell first.
// Motion is the same on every machine: a native host takes the system's setting unless a test names one, and Windows
// Server, which CI runs on, has it off.
export async function launch(options: NonNullable<Parameters<typeof open>[1]> = {}) {
  const locale = options.locale === undefined ? 'zh-CN' : options.locale
  const app = await open('../App.tsx', {
    platform: 'macos', width: 1090, height: 750, locale,
    ...(locale && options.localeSettings === undefined ? { localeSettings: { languages: [locale] } } : {}),
    reducedMotion: false, ...options,
  })
  await app.waitFor('id:shell')
  return app
}
export type App = Awaited<ReturnType<typeof open>>
export const box = (app: App, id: string) => app.layout('id:' + id)!
// The Markdown of the document, read in source mode and left there.
export async function source(app: App) {
  if (!app.shows('id:source')) await app.keyboard.press('mod+/')
  await app.waitFor('id:source')
  return app.value('id:source')
}
// Runs a command of the text from its group in the ≡ menu: the palette lists none of them. The menu is a panel of
// its own on a Mac, so each step waits for what it presses to show.
export async function menu(app: App, group: string, id: string) {
  await app.press('id:menu')
  await app.waitFor('id:paper-menu')
  await app.waitFor('id:menu-tab-' + group)
  await app.press('id:menu-tab-' + group)
  await app.waitFor('id:menu-' + id)
  await app.press('id:menu-' + id)
  await app.waitFor('id:paper-menu', { state: 'gone' })
}
// Presses a row of the menu behind the ⋯ of the open folder.
export async function folderMenu(app: App, id: string) {
  await app.press('id:folder-menu')
  await app.waitFor('id:menu-' + id)
  await app.press('id:menu-' + id)
  await app.waitFor('id:paper-menu', { state: 'gone' })
}
// Undo from the menu: it acts on the document itself, wherever the keyboard focus is. A Mac test app runs in the
// background, where Cmd+Z reaches the system menu's Undo only through the window's focus.
export const undo = (app: App) => menu(app, 'edit', 'undo')
// Opens a file, or a folder in the tree, by its path in Quick Open.
export async function openPath(app: App, path: string) {
  await app.keyboard.press('mod+p')
  await app.waitFor('id:chooser')
  await app.type('id:chooser', path)
  await app.keyboard.press('enter')
  await app.waitFor('id:panel', { state: 'gone' })
}
// A step a native host does not take yet resolves false, so what needs it is left to the headless run. NSH says so with
// a code, or for some steps, `dragAndHold` on a Mac among them, in the words of the error alone.
export const taken = (step: Promise<unknown>) => step.then(() => true, (e: { code?: string; message?: string }) => {
  if (e?.code === 'ERR_NSH_TEST_UNSUPPORTED' || /runs headless|unsupported here/.test(String(e?.message))) return false
  throw e })
// A grey RGB PNG of the given size, for a picture a native host can draw.
export function solidPng(width: number, height: number) {
  const crcs = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1
    return n >>> 0 })
  const crc = (bytes: Buffer) => { let c = ~0; for (const b of bytes) c = crcs[(c ^ b) & 255] ^ c >>> 8; return ~c >>> 0 }
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4); return out }
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2], 8)
  const row = Buffer.alloc(1 + width * 3, 0x9a); row[0] = 0
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}
