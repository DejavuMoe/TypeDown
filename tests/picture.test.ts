import { effect } from 'nsh'
import { expect, test } from 'nsh/test'
import { configure, loadPreferences, measured } from '../src/commands'
import { PICTURE_SIZES, knownSize, pictureRoom, pictureSizes, rememberSize, textWidth } from '../src/picture'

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
