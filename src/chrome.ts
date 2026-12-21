import process from 'process'
import { readFile } from 'fs/promises'
import { Storage, platform, signal } from 'nsh'
import type { WindowMode } from 'nsh/desktop'
// Windows 11's first build. From it on the system rounds a window's corners, tints its border and offers Mica,
// so a hidden title bar looks right as it is; before it, and on Linux, TypeDown draws the frame itself.
export const WINDOWS_11 = 22000
// The build of a Windows release string such as `10.0.19045`, or none for what does not name one (NSH reports
// `10.0` on every Windows, builds included).
export function windowsBuild(release: string | undefined | null) {
  const found = /^\s*10\.0\.(\d{1,6})(?:\.\d+)?\s*$/.exec(release ?? ''); return found ? Number(found[1]) : undefined
}
// The Windows older than 11: a build is known and it is below 22000.
const olderWindows = (os: string, release?: string | null) => {
  const build = os === 'windows' ? windowsBuild(release) : undefined; return build != null && build < WINDOWS_11 }
// Whether the window is drawn without the system's frame: on an older Windows 10 and on Linux. macOS and Windows 11
// keep their native hidden title bars, whose corners, shadows, traffic lights and snap layouts are already right.
export const usesCustomFrame = (os: string, release?: string | null) => os === 'linux' || olderWindows(os, release)
// Whether the system paints a material behind the window: macOS vibrancy and Windows 11's Mica. An older Windows and
// Linux keep the window's own background, so the sidebar there is opaque paper. A Windows whose build is unknown is
// taken for a current one.
export const supportsBackdrop = (os: string, release?: string | null) =>
  os === 'macos' || os === 'windows' && !olderWindows(os, release)
// The product build of a PE file such as ntdll.dll, from its VS_FIXEDFILEINFO: the signature 0xFEEF04BD and the
// structure version 0x00010000, then the file version as four words, the build the third. The resources lie at the
// end of the file, so the search runs backward from there.
export function peBuild(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = bytes.length - 16; at >= 0; at--) {
    if (bytes[at] !== 0xBD || view.getUint32(at, true) !== 0xFEEF04BD || view.getUint32(at + 4, true) !== 0x00010000)
      continue
    const high = view.getUint32(at + 8, true), low = view.getUint32(at + 12, true)
    return high >>> 16 === 10 && (high & 0xFFFF) === 0 ? low >>> 16 : undefined
  }
}
export type Chrome = { custom: boolean; backdrop: boolean }
// What `frame` in storage says, for trying either look on any machine: `custom` or `native`.
const choice = (value: string | null | undefined) => value === 'custom' || value === 'native' ? value : undefined
// The look of the window for `os`. A Windows build is read from `read` (the bytes of ntdll.dll) with at most
// `wait` ms; a build that does not come leaves the native frame. `forced` is the stored `frame` choice.
export async function resolveChrome(os: string, read: () => Promise<Uint8Array>, forced?: string | null, wait = 100):
  Promise<Chrome> {
  const own = choice(forced); let release = ''
  if (os === 'windows' && !own) { let timer: ReturnType<typeof setTimeout> | undefined
    try { const build = await Promise.race([read().then(peBuild),
      new Promise<undefined>(done => { timer = setTimeout(done, wait) })])
      if (build != null) release = '10.0.' + build } catch { /* The native frame stays. */ }
    clearTimeout(timer) }
  const custom = own ? own === 'custom' : usesCustomFrame(os, release)
  return { custom, backdrop: !custom && supportsBackdrop(os, release) }
}
const ntdll = () => readFile(`${process.env.SystemRoot || 'C:\\Windows'}\\System32\\ntdll.dll`)
export const chrome = { ready: signal(false), custom: signal(false), backdrop: signal(true),
  mode: signal<WindowMode>('normal') }
// The window opens once this has resolved, as the chrome it asks for cannot change while it is open.
export async function startChrome() {
  let forced: string | null | undefined
  try { forced = await Storage.getItem('frame') } catch { /* No choice stored. */ }
  const found = await resolveChrome(platform.os, ntdll, forced)
  chrome.custom.set(found.custom); chrome.backdrop.set(found.backdrop); chrome.ready.set(true)
}
// The frame is drawn by the app, and the window is neither maximized nor full screen: it has its own rounded border
// and edges to resize by. A window that fills the screen needs neither, and has no corners to round.
export const framedIn = (custom: boolean, mode: WindowMode) => custom && mode === 'normal'
export const framed = () => framedIn(chrome.custom(), chrome.mode())
