import { writeFile } from 'fs/promises'
import { join } from 'path'
import { effect } from 'nsh'
import { expect, test } from 'nsh/test'
import { configure, loadPreferences, measured } from '../src/commands'
import { LOCALES } from '../src/i18n'
import { PICTURE_SIZES, codecFormatOf, diagnosePictureFailure, initialPictureFailure, knownSize, pictureFailureReason,
  pictureRoom, pictureSizes, rememberSize, textWidth } from '../src/picture'
import { inFolder } from './kit'

test('the size a picture loaded at is remembered by its address, so a card made again starts from it', () => {
  pictureSizes.clear()
  expect(knownSize('a.png')).toBeUndefined()
  expect(rememberSize('a.png', { width: 800, height: 600 })).toBe(true)
  expect(knownSize('a.png')).toEqual({ width: 800, height: 600 })
  // A picture that reports the size it had changes nothing; one that changed is news.
  expect(rememberSize('a.png', { width: 800, height: 600 })).toBe(false)
  expect(rememberSize('a.png', { width: 800, height: 601 })).toBe(true)
  expect(knownSize('a.png')).toEqual({ width: 800, height: 601 })
  // A size that is none is not remembered.
  expect([rememberSize('b.png', { width: 0, height: 10 }), rememberSize('b.png', { width: 10, height: NaN })]).toEqual([false, false])
  expect(knownSize('b.png')).toBeUndefined()
})

test('the cache of sizes is bounded, and lets go the address used longest ago first', () => {
  pictureSizes.clear()
  for (let i = 0; i < PICTURE_SIZES; i++) rememberSize(`p${i}.png`, { width: 10 + i, height: 10 })
  expect(pictureSizes.size).toBe(PICTURE_SIZES)
  // Looking one up is using it: the oldest address is then another one.
  expect(knownSize('p0.png')).toEqual({ width: 10, height: 10 })
  rememberSize('new.png', { width: 5, height: 5 })
  expect(pictureSizes.size).toBe(PICTURE_SIZES)
  expect([knownSize('p0.png') != null, knownSize('p1.png') != null, knownSize('new.png') != null]).toEqual([true, false, true])
  for (let i = 0; i < 1000; i++) rememberSize(`q${i}.png`, { width: 1 + i, height: 1 })
  expect(pictureSizes.size).toBe(PICTURE_SIZES)
  pictureSizes.clear()
})

test('a picture may be as wide as the text, and its room moves with the text and not with a sidebar', () => {
  loadPreferences('{"followWindow":false,"width":668}')
  textWidth.set(668)
  const seen: number[] = []
  effect(() => { seen.push(pictureRoom()) })
  expect(seen).toEqual([668])
  // A sidebar folding away widens the pane: the text keeps its width, and nothing is told.
  for (const width of [850, 1080, 700, 668, 900]) textWidth.set(width)
  expect(seen).toEqual([668])
  // A narrow window does narrow it, and a wide one gives it back.
  textWidth.set(400)
  textWidth.set(400)
  textWidth.set(1000)
  expect(seen).toEqual([668, 400, 668])
  // It goes with the width chosen, and with the window once the text follows that.
  configure({ width: 560 }, false)
  expect(seen.at(-1)).toBe(560)
  configure({ width: 960 }, false)
  expect(seen.at(-1)).toBe(960)
  configure({ followWindow: true }, false)
  expect(seen.at(-1)).toBe(measured())
  loadPreferences(null)
})

function box(type: string, body: number[]): number[] {
  const size = 8 + body.length
  return [size >>> 24, size >> 16 & 0xff, size >> 8 & 0xff, size & 0xff, ...[...type].map(c => c.charCodeAt(0)), ...body]
}
function minimalIso(major: string, compat: string[], w = 32, h = 24): Uint8Array {
  const str = (s: string) => [...s].map(c => c.charCodeAt(0))
  const u32 = (n: number) => [n >>> 24, n >> 16 & 0xff, n >> 8 & 0xff, n & 0xff]
  const ftyp = box('ftyp', [...str(major), 0, 0, 0, 0, ...compat.flatMap(str)])
  const ispe = box('ispe', [0, 0, 0, 0, ...u32(w), ...u32(h)])
  const ipco = box('ipco', ispe)
  const iprp = box('iprp', ipco)
  const meta = box('meta', [0, 0, 0, 0, ...iprp])
  return Uint8Array.from([...ftyp, ...meta])
}

test('#183 picture failure diagnosis distinguishes missing file, unavailable OS codec, corrupt file, and disabled remote across all 5 locales', () =>
  inFolder(async root => {
    expect([
      codecFormatOf('photo.heic'),
      codecFormatOf('dir/photo.HEIF?v=1'),
      codecFormatOf('hero.avif'),
      codecFormatOf('favicon.ico'),
      codecFormatOf('raw.jxl'),
      codecFormatOf('data:image/heic;base64,AAAA'),
      codecFormatOf('data:image/avif;base64,AAAA'),
      codecFormatOf('data:image/x-icon;base64,AAAA'),
      codecFormatOf('photo.png'),
    ]).toEqual(['HEIC', 'HEIF', 'AVIF', 'ICO', 'JXL', 'HEIC', 'AVIF', 'ICO', undefined])

    const heicPath = join(root, 'apple.heic')
    const avifPath = join(root, 'modern.avif')
    const jxlPath = join(root, 'next.jxl')
    const corruptHeicPath = join(root, 'corrupt.heic')
    const missingHeicPath = join(root, 'missing.heic')
    await writeFile(heicPath, minimalIso('heic', ['mif1', 'heic']))
    await writeFile(avifPath, minimalIso('avif', ['mif1', 'avif']))
    await writeFile(jxlPath, Uint8Array.from([0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a]))
    await writeFile(corruptHeicPath, 'not actually a heic file')

    // Missing local file (even with .heic extension) reports 'missing', not 'codec'.
    expect(await diagnosePictureFailure(missingHeicPath, { message: 'failed' })).toEqual({ kind: 'missing' })
    // Valid on-disk HEIC / AVIF / JXL report 'codec' with exact format label (including Windows WIC WINCODEC_ERR_COMPONENTNOTFOUND).
    expect(await diagnosePictureFailure(heicPath, { message: 'WINCODEC_ERR_COMPONENTNOTFOUND' })).toEqual({ kind: 'codec', format: 'HEIC' })
    expect(await diagnosePictureFailure(avifPath, { message: 'decode failed' })).toEqual({ kind: 'codec', format: 'AVIF' })
    expect(await diagnosePictureFailure(jxlPath, { message: 'decode failed' })).toEqual({ kind: 'codec', format: 'JXL' })
    // Corrupt file with .heic extension stays generic 'load' rather than blaming OS codecs.
    expect(await diagnosePictureFailure(corruptHeicPath, { message: 'decode failed' })).toEqual({ kind: 'load' })
    // Data URI for optional codec format reports 'codec' synchronously; remote URL stays 'load'.
    expect(initialPictureFailure('data:image/heic;base64,AAAA')).toEqual({ kind: 'codec', format: 'HEIC' })
    expect(initialPictureFailure('https://example.invalid/a.heic', { message: 'HTTP 404' })).toEqual({ kind: 'load' })

    // Verify all 5 locales produce distinct non-empty localized reasons for missing / codec / remote-off / load.
    const reasonsByLocale = new Map<string, string[]>()
    for (const loc of LOCALES) {
      configure({ language: loc }, false)
      reasonsByLocale.set(loc, [
        pictureFailureReason({ kind: 'remote-off' }),
        pictureFailureReason({ kind: 'missing' }),
        pictureFailureReason({ kind: 'codec', format: 'HEIC' }),
        pictureFailureReason({ kind: 'load' }),
      ])
      expect(reasonsByLocale.get(loc)!.every(s => s.length > 0)).toBe(true)
    }
    expect(reasonsByLocale.get('zh-Hans')).toEqual([
      '远程图片已在设置中关闭',
      '图片文件不存在',
      '当前系统缺少 HEIC 解码器',
      '图片无法加载',
    ])
    expect(reasonsByLocale.get('en')).toEqual([
      'Remote pictures are off',
      'Picture file not found',
      'System HEIC decoder unavailable',
      'The picture did not load',
    ])
    expect(reasonsByLocale.get('zh-Hant')).not.toEqual(reasonsByLocale.get('zh-Hans'))
    expect(reasonsByLocale.get('ja')).not.toEqual(reasonsByLocale.get('en'))
    expect(reasonsByLocale.get('ko')).not.toEqual(reasonsByLocale.get('en'))
    configure({ language: 'system' }, false)
  }))
