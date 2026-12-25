// How things of the interface move: where they start, where they end, and when they do not move at all.
import { readFile } from 'fs/promises'
import { resolve } from 'path'
import { AnimatedValue, reduceMotion, signal } from 'nsh'
import { expect, open, test } from 'nsh/test'
import { lessOf } from '../src/grow'
import { MENU_CLOSE, MENU_OPEN, SHUTS, menuMotion } from '../src/motion'
import { createSlides } from '../src/slide'

test('rows glide only while some of them go and the others keep their order', () => {
  const rows = ['a', 'b', 'c', 'd'], cases: [string, boolean][] = [['bd', true], ['', true], ['abcd', true], ['db', false], ['abx', false]]
  for (const [now, glides] of cases) expect([now, lessOf(rows, [...now])]).toEqual([now, glides])
})

test('a page comes from faint ink and from the side of its row, and one that follows at once is simply there', async () => {
  const start = async (reducedMotion: boolean) => { const app = await open('./motion-app.tsx', { reducedMotion })
    const told = () => app.texts().find(text => text.startsWith('at '))
    const read = async (id: string) => { await app.press('id:' + id); await app.waitUntil(() => !!told())
      return told()!.split(' ').slice(1).map(Number) }
    return { read, rest: async () => { await app.wait(700); expect(await read('tell')).toEqual([1, 0]) } } }
  const { read, rest } = await start(false)
  for (const [id, side] of [['down', 1], ['up', -1]] as const) { const [ink, way] = await read(id)
    expect([ink >= 0.3, ink < 1, Math.sign(way), Math.abs(way) <= 8]).toEqual([true, true, side, true]); await rest() }
  // The other view of a document comes from no side, and while a key is held the next page is there at once.
  const [ink, way] = await read('none'); expect([ink < 1, way]).toEqual([true, 0]); await rest()
  expect(await read('held')).toEqual([1, 0])
  expect(await (await start(true)).read('down')).toEqual([1, 0])
})

test('a row of the tree starts where it was seen and ends where it stands, whatever folder opens or shuts', () => {
  // Where something is on its way cannot be read without a window. Where it starts and ends can.
  const real = AnimatedValue.prototype.interpolate
  AnimatedValue.prototype.interpolate = ((range: unknown) => range) as unknown as typeof real
  const kids: Record<string, number> = { b: 3, c: 2, big: 9 }, room = 5, pitch = 10
  const list = (open: string[]) => ['a', 'b', 'c', 'big', 'z'].flatMap(id => [id, ...open.includes(id) ?
    Array.from({ length: kids[id] }, (_, i) => `${id}/${i}`) : []])
  // How far from its place something is drawn when the folder is shut, 0, and when it is open, 1.
  const off = (steps: { translateY: unknown }[] = [], when: 0 | 1) =>
    steps.reduce((sum, { translateY }) => sum + (translateY as { outputRange: number[] }).outputRange[when], 0)
  try {
    for (const [open, dir, back] of [[[], 'b', 0], [['b'], 'b', 0], [['b'], 'b', 20], [['b'], 'c', 0], [['b', 'c'], 'b', 0],
      [[], 'big', 0], [['big'], 'big', 0], [['c', 'big'], 'big', 40]] as [string[], string, number][]) {
      const now = signal(open), opens = !open.includes(dir), next = opens ? [...open, dir] : open.filter(id => id !== dir)
      const slides = createSlides<string>(() => new Map(list(now()).map((id, i) => [id, i])), id => now().includes(id),
        (id, dir) => id.startsWith(dir + '/'), pitch)
      const old = list(open), to = list(next), rows = Math.abs(to.length - old.length), top = old.indexOf(dir)
      const gone = old.slice(top + 1, top + 1 + (!opens ? Math.min(rows, room) : rows > room ? room : 0))
      slides.run(() => now.set(next), { dir, opens, rows, back, gone }, room)
      const first = opens ? 0 : 1, last = opens ? 1 : 0, one = slides.live()[0], sent = slides.rides(one).transform
      to.forEach((id, i) => { const { transform } = slides.style(id), was = old.indexOf(id)
        expect([dir, id, off(transform, last)]).toEqual([dir, id, 0])
        // A tree that scrolls back by itself shows all its rows that much further down. Rows that come from out of sight
        // come from as far below as there is room for, and those that go there are only drawn on.
        if (was >= 0 && (was <= top || rows <= room))
          expect([dir, id, i * pitch + back + off(transform, first)]).toEqual([dir, id, was * pitch]) })
      if (gone.length) expect([dir, back + off(sent, first), off(sent, last)]).toEqual([dir, 0, opens ? room * pitch : 0])
    }
  } finally { AnimatedValue.prototype.interpolate = real }
})

test('menu motion uses composite scale, translateY and opacity with Option A timing and instant reduced motion', async () => {
  expect(MENU_OPEN).toEqual({ duration: 220, easing: [0.22, 1, 0.36, 1] })
  expect(MENU_CLOSE).toEqual({ duration: 150, easing: 'easeIn' })
  expect(SHUTS).toBe(150)

  const realInterp = AnimatedValue.prototype.interpolate
  const realTiming = AnimatedValue.prototype.timing
  const realSet = AnimatedValue.prototype.set
  const calls: { to: number; options?: unknown }[] = [], sets: number[] = []
  AnimatedValue.prototype.interpolate = ((range: unknown) => range) as unknown as typeof realInterp
  AnimatedValue.prototype.timing = (function (to: number, options?: unknown) {
    calls.push({ to, options }); return Promise.resolve({ finished: true })
  }) as unknown as typeof realTiming
  AnimatedValue.prototype.set = (function (v: number) { sets.push(v) }) as unknown as typeof realSet
  try {
    const leaving = signal(false), up = signal(false)
    const m = menuMotion(leaving, up)
    expect(calls).toEqual([{ to: 1, options: MENU_OPEN }])
    expect(m.style()).toEqual({
      opacity: m.progress,
      transform: [
        { translateY: { inputRange: [0, 1], outputRange: [-6, 0] } },
        { scale: { inputRange: [0, 1], outputRange: [0.95, 1] } },
      ],
    })
    // Opening upward flips the vertical shift to +6 -> 0 while keeping scale and opacity unified.
    up.set(true)
    expect(m.style().transform[0]).toEqual({ translateY: { inputRange: [0, 1], outputRange: [6, 0] } })
    // Leaving reverses with MENU_CLOSE, and calling it back reverses with MENU_OPEN.
    leaving.set(true)
    expect(calls.at(-1)).toEqual({ to: 0, options: MENU_CLOSE })
    leaving.set(false)
    expect(calls.at(-1)).toEqual({ to: 1, options: MENU_OPEN })

    // Verify Grow has no delayed inner opacity fade and passes presses through when leaving.
    const growSrc = await readFile(resolve('src/grow.tsx'), 'utf8')
    expect(growSrc).not.toContain('delay-[60ms]')
    expect(growSrc).toContain("pointerEvents: p.leaving() ? 'none' : 'box-none'")
    expect(reduceMotion()).toBe(false)
  } finally {
    AnimatedValue.prototype.interpolate = realInterp
    AnimatedValue.prototype.timing = realTiming
    AnimatedValue.prototype.set = realSet
  }
})
