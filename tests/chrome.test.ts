import { expect, test } from 'nsh/test'
import { framedIn, peBuild, resolveChrome, supportsBackdrop, usesCustomFrame, windowsBuild } from '../src/chrome'

// A file the size of a DLL with the version resource at its end: padding, noise that looks a little like the
// signature, then VS_FIXEDFILEINFO naming `10.0.<build>.<revision>`.
function pe(build: number, { major = 10, minor = 0, revision = 5071, struct = 0x00010000 } = {}) {
  const bytes = new Uint8Array(4096).fill(0x90), view = new DataView(bytes.buffer)
  bytes.set([0xBD, 0x04, 0xEF, 0xFE, 0xBD, 0x04, 0xEF], 100)
  const at = bytes.length - 80
  view.setUint32(at, 0xFEEF04BD, true); view.setUint32(at + 4, struct, true)
  view.setUint32(at + 8, (major << 16 | minor) >>> 0, true); view.setUint32(at + 12, (build << 16 | revision) >>> 0, true)
  return bytes
}

test('the Windows build is read from a release string, and from nothing else', () => {
  expect(windowsBuild('10.0.19045')).toBe(19045)
  expect(windowsBuild('10.0.22631.4602')).toBe(22631)
  expect(windowsBuild(' 10.0.26100 ')).toBe(26100)
  for (const odd of ['10.0', '', 'x', '6.3.9600', '10.0.', '10.0.abc', '11.0.22000', undefined, null])
    expect([odd, windowsBuild(odd)]).toEqual([odd, undefined])
})

test('the app draws its own frame on an older Windows 10 and on Linux, and the system’s stays on macOS and Windows 11', () => {
  expect(usesCustomFrame('macos')).toBe(false)
  expect(usesCustomFrame('macos', '10.0.19045')).toBe(false)
  for (const release of ['10.0.22000', '10.0.22631', '10.0.26100']) expect([release, usesCustomFrame('windows', release)]).toEqual([release, false])
  for (const release of ['10.0.19045', '10.0.18363', '10.0.21999']) expect([release, usesCustomFrame('windows', release)]).toEqual([release, true])
  expect(usesCustomFrame('linux')).toBe(true)
  expect(usesCustomFrame('linux', '6.8')).toBe(true)
  // A build that is not known is taken for a current Windows: the system's frame, as before.
  expect([usesCustomFrame('windows'), usesCustomFrame('windows', '10.0')]).toEqual([false, false])
  for (const other of ['ios', 'android', 'web']) expect(usesCustomFrame(other)).toBe(false)
})

test('the system paints a material behind the window on macOS and Windows 11 alone', () => {
  expect(supportsBackdrop('macos')).toBe(true)
  for (const release of ['10.0.22000', '10.0.22631', '10.0.26100']) expect(supportsBackdrop('windows', release)).toBe(true)
  for (const release of ['10.0.19045', '10.0.18363']) expect(supportsBackdrop('windows', release)).toBe(false)
  expect([supportsBackdrop('linux'), supportsBackdrop('linux', '6.8')]).toEqual([false, false])
  expect(supportsBackdrop('windows')).toBe(true)
})

test('a window fills its screen without the app’s border and edges', () => {
  expect(framedIn(true, 'normal')).toBe(true)
  for (const mode of ['maximized', 'fullScreen'] as const) expect([mode, framedIn(true, mode)]).toEqual([mode, false])
  expect([framedIn(false, 'normal'), framedIn(false, 'maximized')]).toEqual([false, false])
})

test('the build of a system file is read from its version resource, searching back from the end', () => {
  expect([peBuild(pe(19045)), peBuild(pe(22631)), peBuild(pe(18363)), peBuild(pe(26100))]).toEqual([19045, 22631, 18363, 26100])
  // The last resource wins over bytes that only look like it, and a file that is not Windows 10 or later names none.
  expect(peBuild(pe(19045, { revision: 0xFFFF }))).toBe(19045)
  expect(peBuild(pe(9600, { major: 6, minor: 3 }))).toBeUndefined()
  expect(peBuild(pe(19045, { struct: 0x00020000 }))).toBeUndefined()
  expect([peBuild(new Uint8Array(0)), peBuild(new Uint8Array(10)), peBuild(new Uint8Array(4096))]).toEqual([undefined, undefined, undefined])
  // A view into a larger buffer is read where it is.
  const inner = pe(19045), outer = new Uint8Array(inner.length + 64); outer.set(inner, 64)
  expect(peBuild(outer.subarray(64))).toBe(19045)
})

test('the chrome of a window follows the platform, and the Windows build is read in at most a moment', async () => {
  const never = () => new Promise<Uint8Array>(() => {}), fail = () => Promise.reject(Error('no such file'))
  let reads = 0; const file = (build: number) => () => { reads++; return Promise.resolve(pe(build)) }
  expect(await resolveChrome('windows', file(19045))).toEqual({ custom: true, backdrop: false })
  expect(await resolveChrome('windows', file(18363))).toEqual({ custom: true, backdrop: false })
  expect(await resolveChrome('windows', file(22000))).toEqual({ custom: false, backdrop: true })
  expect(await resolveChrome('windows', file(22631))).toEqual({ custom: false, backdrop: true })
  // A file that cannot be read, or that comes too late, or names no build, leaves the system’s frame.
  expect(await resolveChrome('windows', fail)).toEqual({ custom: false, backdrop: true })
  const before = Date.now()
  expect(await resolveChrome('windows', never, undefined, 20)).toEqual({ custom: false, backdrop: true })
  expect(Date.now() - before).toBeLessThan(1000)
  expect(await resolveChrome('windows', () => Promise.resolve(new Uint8Array(64)))).toEqual({ custom: false, backdrop: true })
  // macOS and Linux never read a file.
  reads = 0
  expect(await resolveChrome('macos', file(19045))).toEqual({ custom: false, backdrop: true })
  expect(await resolveChrome('linux', file(22631))).toEqual({ custom: true, backdrop: false })
  expect(reads).toBe(0)
  // The choice kept in storage wins on every platform, and anything else in it is ignored.
  expect(await resolveChrome('macos', file(1), 'custom')).toEqual({ custom: true, backdrop: false })
  expect(await resolveChrome('linux', file(1), 'native')).toEqual({ custom: false, backdrop: false })
  expect(await resolveChrome('windows', file(19045), 'native')).toEqual({ custom: false, backdrop: true })
  expect(await resolveChrome('windows', file(22631), 'custom')).toEqual({ custom: true, backdrop: false })
  expect(reads).toBe(0)
  expect(await resolveChrome('linux', file(1), 'maybe')).toEqual({ custom: true, backdrop: false })
})
