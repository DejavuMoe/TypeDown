import { readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import process from 'process'
// A trail of what the app did, for finding a fault afterwards: off until Preferences turn it on, kept in one file
// beside the app's own data and sent nowhere. It names commands, files by their names alone, and errors as the
// system gave them; never a word of a document. The file is written a moment after each line, so what led up
// to a crash is on disk, and only its latest part is kept.
const LIMIT = 256 * 1024
export const logPath = (base = process.dataDir) => base ? join(base, 'typedown.log') : ''
let on = false, lines: string[] = [], size = 0, timer: ReturnType<typeof setTimeout> | undefined, loaded = false
let writing: Promise<unknown> = Promise.resolve(), target = logPath()
const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 23)
// The name of a file or folder, without the folders it lies in.
export const named = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? ''
function said(value: unknown): string {
  if (value instanceof Error) return value.stack && value.stack.includes(value.message) ? value.stack :
    `${value.name}: ${value.message}\n${value.stack ?? ''}`.trim()
  if (typeof value === 'string') return value
  try { return JSON.stringify(value) ?? String(value) } catch { return String(value) }
}
function flush() { timer = undefined; const text = lines.join('\n') + '\n', to = target; if (!to) return
  writing = writing.then(() => writeFile(to, text)).catch(() => {}) }
export function log(what: string, ...details: unknown[]) { if (!on) return
  const line = [stamp(), what, ...details.map(said)].join('  ').slice(0, 4000)
  lines.push(line); size += line.length + 1
  // Past the limit the older half goes.
  while (size > LIMIT && lines.length > 1) size -= lines.shift()!.length + 1
  timer ??= setTimeout(flush, 40)
} // Turned on, the trail goes on after what the file already holds; turned off, what was said is written and no more.
export async function setLogging(next: boolean, base = process.dataDir) { if (next === on && logPath(base) === target)
    return
  target = logPath(base); on = next && !!target
  if (!on) { if (timer) { clearTimeout(timer); flush() } loaded = false; lines = []; size = 0; return writing }
  if (!loaded) { loaded = true; const fresh = lines
    const old = await readFile(target).then(bytes => new TextDecoder().decode(bytes), () => '')
    lines = [...old.split('\n').filter(Boolean).slice(-2000), ...fresh]
    size = lines.reduce((n, l) => n + l.length + 1, 0)
  } log('log on', `platform ${process.platform}`)
} // What is warned of or goes wrong anywhere in the app joins the trail, and is still said to the console.
for (const level of ['warn', 'error'] as const) { const said = console[level].bind(console)
  console[level] = (...args: unknown[]) => { log(level, ...args); said(...args) } }
export const logged = () => writing
