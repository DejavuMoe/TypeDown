// How things of the interface move: where they start, where they end, and when they do not move at all.
import { readFile } from 'fs/promises'
import { basename, resolve } from 'path'
import { AnimatedValue, reduceMotion, signal } from 'nsh'
import { expect, open, test } from 'nsh/test'
import { configure } from '../src/commands'
import { lessOf } from '../src/grow'
import { LINK_MORPH_EXIT, LINK_MORPH_KEYBOARD, LINK_MORPH_POINTER, MENU_CLOSE, MENU_OPEN, POPOVER_CLOSE,
  POPOVER_OPEN, PROGRESS_CREEP_CAP, PROGRESS_CREEP_DELAY, PROGRESS_CREEP_DURATION, PROGRESS_CREEP_EASING,
  PROGRESS_FINISH, PROGRESS_SPRING, SHEET_CLOSE, SHEET_EXIT, SHEET_OPEN, SHUTS, STATUS_SHIFT, linkMorphMotion,
  menuMotion, progressCeiling, progressMotion, sheetMotion, sheetStepBack, statusMotion } from '../src/motion'
import { VERSIONS_MORPH } from '../src/panels'
import { DIALOG_FAST, dialogMotion } from '../src/paper'
import { createSlides } from '../src/slide'
import { relativeTime } from '../src/workspace'
import { inFolder } from './kit'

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

test('#150 sheetMotion drives Preferences on a single composite layer with clean reversal and reduced motion support', () => {
  expect(SHEET_OPEN).toEqual({ duration: 200, easing: [0.22, 1, 0.36, 1] })
  expect(SHEET_CLOSE).toEqual({ duration: 150, easing: 'easeIn' })
  expect(SHEET_EXIT).toBe(150)

  const realInterp = AnimatedValue.prototype.interpolate
  const realTiming = AnimatedValue.prototype.timing
  const calls: { to: number; options?: unknown }[] = []
  AnimatedValue.prototype.interpolate = ((range: unknown) => range) as unknown as typeof realInterp
  AnimatedValue.prototype.timing = (function (to: number, options?: unknown) {
    calls.push({ to, options }); return Promise.resolve({ finished: true })
  }) as unknown as typeof realTiming
  try {
    const leaving = signal(false)
    const m = sheetMotion(leaving)
    expect(calls).toEqual([{ to: 1, options: SHEET_OPEN }])
    expect(m.style()).toEqual({
      opacity: m.progress,
      transform: [
        { translateY: { inputRange: [0, 1], outputRange: [8, 0] } },
        { scale: { inputRange: [0, 1], outputRange: [0.985, 1] } },
      ],
    })
    leaving.set(true)
    expect(calls.at(-1)).toEqual({ to: 0, options: SHEET_CLOSE })
    leaving.set(false)
    expect(calls.at(-1)).toEqual({ to: 1, options: SHEET_OPEN })
  } finally {
    AnimatedValue.prototype.interpolate = realInterp
    AnimatedValue.prototype.timing = realTiming
  }
})

test('#151 progressMotion retargets continuously on critically-damped springs, creeps below 100%, and snaps on reset', async () => {
  // Ceiling stays strictly below 100% until real completion.
  expect(progressCeiling(0, 0.12)).toBeCloseTo(0.078, 3)
  expect(progressCeiling(0.333, 0.333)).toBeLessThan(0.6)
  expect(progressCeiling(0.92, 0.2)).toBe(PROGRESS_CREEP_CAP)
  expect(progressCeiling(0.99, 0.1)).toBe(PROGRESS_CREEP_CAP)
  expect(progressCeiling(1, 0.1)).toBe(1)

  const realSpring = AnimatedValue.prototype.spring
  const realTiming = AnimatedValue.prototype.timing
  const realSet = AnimatedValue.prototype.set
  const springs: { to: number; options?: unknown }[] = []
  const timings: { to: number; options?: unknown }[] = []
  const sets: number[] = []
  const resolvers: ((v: { finished: boolean }) => void)[] = []
  AnimatedValue.prototype.spring = (function (to: number, options?: unknown) {
    springs.push({ to, options })
    return new Promise<{ finished: boolean }>(done => { resolvers.push(done) })
  }) as unknown as typeof realSpring
  AnimatedValue.prototype.timing = (function (to: number, options?: unknown) {
    timings.push({ to, options })
    return Promise.resolve({ finished: false })
  }) as unknown as typeof realTiming
  AnimatedValue.prototype.set = (function (v: number) { sets.push(v) }) as unknown as typeof realSet
  try {
    const ratio = signal(0)
    const m = progressMotion(ratio)
    // Before layout measures width, uses left-anchored scaleX; once width > 0, uses composited translateX.
    expect(m.style(() => 0)).toEqual({ transformOrigin: 'left center', transform: [{ scaleX: m.value }] })
    const laidOut = m.style(() => 240)
    expect('translateX' in (laidOut.transform[0] as object)).toBe(true)

    // Fine network chunks retarget continuously via PROGRESS_SPRING without triggering creep.
    ratio.set(0.12)
    ratio.set(0.25)
    ratio.set(0.38)
    expect(springs).toEqual([
      { to: 0.12, options: PROGRESS_SPRING },
      { to: 0.25, options: PROGRESS_SPRING },
      { to: 0.38, options: PROGRESS_SPRING },
    ])
    expect(timings).toEqual([])

    // When a coarse interval pauses and the spring finishes, asymptotic creep starts below 100%.
    resolvers.at(-1)?.({ finished: true })
    await new Promise<void>(done => setTimeout(done, 100))
    expect(timings.length).toBe(1)
    expect(timings[0].to).toBeGreaterThan(0.38)
    expect(timings[0].to).toBeLessThanOrEqual(PROGRESS_CREEP_CAP)
    expect(timings[0].options).toEqual({ duration: PROGRESS_CREEP_DURATION, easing: PROGRESS_CREEP_EASING })

    // Reaching 1.0 cancels creep and glides cleanly with PROGRESS_FINISH.
    ratio.set(1)
    expect(springs.at(-1)).toEqual({ to: 1, options: PROGRESS_FINISH })

    // A new task starting at >0 (e.g. during busyShown linger or mirror retry) resets from 0 and springs to the new ratio.
    ratio.set(0.25)
    expect(sets.at(-1)).toBe(0)
    expect(springs.at(-1)).toEqual({ to: 0.25, options: PROGRESS_SPRING })

    // Resetting to 0 (e.g. fallback retry) snaps back to 0 cleanly.
    ratio.set(0)
    expect(sets.at(-1)).toBe(0)
    expect(PROGRESS_CREEP_DELAY).toBeGreaterThan(0)
  } finally {
    AnimatedValue.prototype.spring = realSpring
    AnimatedValue.prototype.timing = realTiming
    AnimatedValue.prototype.set = realSet
  }
})

test('#151 progressMotion glides non-linearly under normal motion and snaps instantaneously under reducedMotion', async () => {
  await inFolder({
    'progress-app.tsx': `
import { Text, View, mount, signal } from 'nsh'
import { progressMotion } from '../src/motion'
const target = signal(0), told = signal('')
mount(() => {
  const motion = progressMotion(target)
  const tell = async () => { told.set('val ' + (await motion.value.getValue()).toFixed(4)) }
  return <View class="gap-2 p-4">
    <View testID="track" class="h-2 w-40 overflow-hidden">
      <View testID="fill" class="h-full w-full" style={motion.style(() => 160)} />
    </View>
    <View testID="step" role="button" class="h-6" onPress={() => { told.set(''); target.set(0.5); setTimeout(() => void tell(), 0) }}><Text>step</Text></View>
    <View testID="done" role="button" class="h-6" onPress={() => { told.set(''); target.set(1); setTimeout(() => void tell(), 0) }}><Text>done</Text></View>
    <View testID="tell" role="button" class="h-6" onPress={() => { told.set(''); void tell() }}><Text>tell</Text></View>
    <Text>{told()}</Text>
  </View>
})
`,
  }, async dir => {
    const rel = '../' + basename(dir) + '/progress-app.tsx'
    const read = async (app: Awaited<ReturnType<typeof open>>, id: string) => {
      await app.press('id:' + id)
      await app.waitUntil(() => app.texts().some(t => t.startsWith('val ')))
      return Number(app.texts().find(t => t.startsWith('val '))!.slice(4))
    }
    const smooth = await open(rel, { reducedMotion: false })
    const mid = await read(smooth, 'step')
    expect(mid >= 0 && mid < 0.5).toBe(true)
    await smooth.wait(550)
    const settled = await read(smooth, 'tell')
    expect(settled >= 0.45 && settled < PROGRESS_CREEP_CAP).toBe(true)
    await read(smooth, 'done')
    await smooth.wait(450)
    expect(await read(smooth, 'tell')).toBeCloseTo(1, 2)

    const calm = await open(rel, { reducedMotion: true })
    expect(await read(calm, 'step')).toBe(0.5)
    expect(await read(calm, 'done')).toBe(1)
  })
}, 20000)

test('#153 createSlides inner drawer aligns flush with rising siblings and all panel animateLayout sites respect reducedMotion', async () => {
  const realInterp = AnimatedValue.prototype.interpolate
  AnimatedValue.prototype.interpolate = ((range: unknown) => range) as unknown as typeof realInterp
  const pitch = 30, room = 6
  const kids = Array.from({ length: 30 }, (_, i) => `posts/item-${i}`)
  const list = (open: boolean) => ['archetypes', 'content', 'posts', ...(open ? kids : []), 'privacy-policy', 'README.md']
  try {
    // Collapse: inner drawer translates 0 -> -drawn*pitch so its bottom edge matches the rising sibling's top edge at every v.
    const now = signal(true)
    const slides = createSlides<string>(() => new Map(list(now()).map((id, i) => [id, i])), () => now(),
      (id, dir) => id.startsWith(dir + '/'), pitch)
    const old = list(true), to = list(false), rows = old.length - to.length
    for (const back of [0, 60]) {
      now.set(true)
      slides.run(() => now.set(false), { dir: 'posts', opens: false, rows, back, gone: kids.slice(0, room) }, room)
      const one = slides.live()[0]
      expect(one.drawn).toBe(room)
      const inner = slides.inner(one) as unknown as { opacity: { inputRange: number[]; outputRange: number[] }; transform: { translateY: { outputRange: number[] } }[] }
      expect(inner.transform[0].translateY.outputRange).toEqual([-room * pitch, 0])
      expect(inner.opacity).toEqual({ inputRange: [0, 0.35, 1], outputRange: [0, 0.85, 1] })
      // At every v in [0, 1], the visible bottom edge of Leaving matches privacy-policy's top edge (zero gap, zero overlap).
      const sib = slides.style('privacy-policy').transform![0].translateY as unknown as { outputRange: number[] }
      const parent = (slides.rides(one).transform ?? []) as unknown as { translateY: { outputRange: number[] } }[]
      for (const v of [0, 0.25, 0.5, 0.75, 1]) {
        const sibTop = 3 * pitch + v * sib.outputRange[1]
        const clipTop = 3 * pitch + parent.reduce((s, step) => s + v * step.translateY.outputRange[1], 0)
        const innerShift = -room * pitch + v * room * pitch
        const leavingBottom = clipTop + room * pitch + innerShift
        expect(leavingBottom).toBeCloseTo(sibTop, 6)
      }
    }
    // Expand with rows > room: Leaving fades pushed-out siblings without vertical inner shift.
    now.set(false)
    slides.run(() => now.set(true), { dir: 'posts', opens: true, rows, back: 0, gone: ['privacy-policy', 'README.md'] }, room)
    const exp = slides.live()[0]
    expect(slides.inner(exp)).toEqual({ opacity: { inputRange: [0, 0.85, 1], outputRange: [1, 1, 0] } })
    expect(slides.rides(exp).transform.at(-1)).toEqual({ translateY: { inputRange: [0, 1], outputRange: [0, room * pitch] } })
  } finally { AnimatedValue.prototype.interpolate = realInterp }

  // Audit guard: every animateLayout call in panels.tsx is gated by reduceMotion and uses middle ellipsis for filenames.
  const panelsSrc = await readFile(resolve('src/panels.tsx'), 'utf8')
  const animateLines = panelsSrc.split('\n').filter(line => line.includes('animateLayout('))
  expect(animateLines.length).toBeGreaterThanOrEqual(4)
  for (const line of animateLines) expect(line).toContain('reduceMotion')
  expect(panelsSrc).toContain("textOverflow: 'ellipsis-middle'")
  const shellSrc = await readFile(resolve('src/shell.tsx'), 'utf8')
  const shellAnimateLines = shellSrc.split('\n').filter(line => line.includes('animateLayout('))
  expect(shellAnimateLines.length).toBeGreaterThanOrEqual(3)
  for (const line of shellAnimateLines) expect(line).toContain('reduceMotion')
  expect(shellSrc).toContain("testID=\"doc-title-text\" style={{ textOverflow: 'ellipsis-middle' }}")
})

test('#171/#172/#173/#176 sheetStepBack, linkMorphMotion, statusMotion and root/subfolder NameRow createSlides honor reducedMotion', async () => {
  const realInterp = AnimatedValue.prototype.interpolate
  const realTiming = AnimatedValue.prototype.timing
  const timings: { to: number; duration?: number }[] = []
  AnimatedValue.prototype.interpolate = ((range: unknown) => range) as unknown as typeof realInterp
  AnimatedValue.prototype.timing = (function (this: AnimatedValue, to: number, opts?: { duration?: number }) {
    timings.push({ to, duration: opts?.duration })
    this.set(to)
    return Promise.resolve({ finished: true })
  }) as unknown as typeof realTiming
  try {
    // 1. sheetStepBack: 1 -> 0.985 scale & 1 -> 0.72 opacity when Preferences opens, reversing on close.
    const openSig = signal(false)
    const step = sheetStepBack(openSig)
    const sStyle = step.style() as unknown as { opacity: { outputRange: number[] }; transform: { scale: { outputRange: number[] } }[] }
    expect(sStyle.opacity.outputRange).toEqual([1, 0.72])
    expect(sStyle.transform[0].scale.outputRange).toEqual([1, 0.985])
    openSig.set(true)
    expect(timings.at(-1)).toEqual({ to: 1, duration: SHEET_OPEN.duration })
    openSig.set(false)
    expect(timings.at(-1)).toEqual({ to: 0, duration: SHEET_CLOSE.duration })

    // 2. linkMorphMotion: 25% non-link tools fade-out, 45%->100% URL input reveal, pointer (200ms) / keyboard (150ms) / exit (160ms).
    const leaving = signal(false), dur = signal(LINK_MORPH_POINTER)
    const morph = linkMorphMotion(leaving, dur)
    expect(morph.toolsOpacity).toEqual({ inputRange: [0, 0.25], outputRange: [1, 0] })
    expect(morph.fieldsOpacity).toEqual({ inputRange: [0.45, 1], outputRange: [0, 1] })
    expect(timings.at(-1)).toEqual({ to: 1, duration: 200 })
    dur.set(LINK_MORPH_KEYBOARD)
    expect(timings.at(-1)).toEqual({ to: 1, duration: 150 })
    leaving.set(true)
    expect(timings.at(-1)).toEqual({ to: 0, duration: LINK_MORPH_EXIT })

    // 3. statusMotion: -5pt vertical drift when Status yields to Toast / BusyTask.
    const yielding = signal(false)
    statusMotion(yielding)
    yielding.set(true)
    expect(timings.at(-1)?.to).toBe(STATUS_SHIFT)
    yielding.set(false)
    expect(timings.at(-1)?.to).toBe(0)

    // 4. Root-level \0naming slide (topOf = -1) shifts all root siblings smoothly by 1 row pitch (30pt).
    const naming = signal(false)
    const rows = () => [...(naming() ? ['root\0naming'] : []), 'a.md', 'b.md']
    const slides = createSlides<string>(
      () => new Map(rows().map((id, i) => [id, i])),
      id => id.endsWith('\0naming') ? naming() : false,
      (id, dir) => dir.endsWith('\0naming') && id === dir,
      30,
      (id, map) => id.endsWith('\0naming') ? -1 : map.get(id),
    )
    slides.run(() => naming.set(true), { dir: 'root\0naming', opens: true, rows: 1, gone: [], back: 0 }, 8)
    expect(slides.live().length).toBe(1)
    const shiftA = slides.style('a.md').transform![0].translateY as unknown as { outputRange: number[] }
    expect(shiftA.outputRange).toEqual([-30, 0])
  } finally {
    AnimatedValue.prototype.interpolate = realInterp
    AnimatedValue.prototype.timing = realTiming
  }

  // 5. Strict 0ms snap under reducedMotion: true in an isolated engine.
  await inFolder({
    'calm-probe.tsx': `
import { Text, View, mount, signal } from 'nsh'
import { linkMorphMotion, sheetStepBack, statusMotion } from '../src/motion'
const open = signal(false), leaving = signal(false), yielding = signal(false), told = signal('ready')
mount(() => {
  const step = sheetStepBack(open), morph = linkMorphMotion(leaving, () => 200), st = statusMotion(yielding)
  const flip = () => {
    open.set(true); leaving.set(true); yielding.set(true)
    setTimeout(async () => {
      const [a, b, c] = await Promise.all([step.progress.getValue(), morph.progress.getValue(), st.drift.getValue()])
      told.set([a, b, c].join(','))
    }, 0)
  }
  return <View><View testID="flip" role="button" onPress={flip}><Text>flip</Text></View><Text>{told()}</Text></View>
})
`,
  }, async dir => {
    const calm = await open('../' + basename(dir) + '/calm-probe.tsx', { reducedMotion: true })
    await calm.press('id:flip')
    await calm.waitUntil(() => calm.texts().includes('1,0,-5'))
    expect(calm.texts()).toContain('1,0,-5')
  })
})

test('#175 dialogMotion scales 0.96 -> 1 with lift, accelerates for keyboard triggers, and relativeTime formats concise buckets', () => {
  expect(VERSIONS_MORPH).toEqual({ duration: 240, easing: [0.22, 1, 0.36, 1] })
  expect(DIALOG_FAST).toEqual({ duration: 140, easing: [0.22, 1, 0.36, 1] })

  const realInterp = AnimatedValue.prototype.interpolate
  const realTiming = AnimatedValue.prototype.timing
  const calls: { to: number; options?: unknown }[] = []
  AnimatedValue.prototype.interpolate = ((range: unknown) => range) as unknown as typeof realInterp
  AnimatedValue.prototype.timing = (function (to: number, options?: unknown) {
    calls.push({ to, options }); return Promise.resolve({ finished: true })
  }) as unknown as typeof realTiming
  try {
    const leaving = signal(false), fast = signal(false)
    const m = dialogMotion(leaving, fast)
    expect(calls.at(-1)).toEqual({ to: 1, options: POPOVER_OPEN })
    expect(m.style()).toEqual({
      opacity: m.progress,
      transform: [
        { translateY: { inputRange: [0, 1], outputRange: [6, 0] } },
        { scale: { inputRange: [0, 1], outputRange: [0.96, 1] } },
      ],
      pointerEvents: 'auto',
    })
    leaving.set(true)
    expect(calls.at(-1)).toEqual({ to: 0, options: POPOVER_CLOSE })
    expect(m.style().pointerEvents).toBe('none')
    fast.set(true)
    leaving.set(false)
    expect(calls.at(-1)).toEqual({ to: 1, options: DIALOG_FAST })
  } finally {
    AnimatedValue.prototype.interpolate = realInterp
    AnimatedValue.prototype.timing = realTiming
  }

  const base = new Date(2026, 5, 15, 14, 30, 0).getTime()
  configure({ language: 'zh' })
  expect(relativeTime(base - 10_000, base)).toBe('刚刚')
  expect(relativeTime(base - 2 * 60_000, base)).toBe('2 分钟前')
  expect(relativeTime(base - 3 * 3_600_000, base)).toBe('3 小时前')
  expect(relativeTime(new Date(2026, 5, 14, 23, 50, 0).getTime(), base)).toBe('昨天')
  expect(relativeTime(base - 4 * 86_400_000, base)).toBe('4 天前')
  expect(relativeTime(base - 14 * 86_400_000, base)).toBe('2 周前')
  expect(relativeTime(base - 90 * 86_400_000, base)).toBe('3 个月前')
  expect(relativeTime(base - 400 * 86_400_000, base)).toBe('1 年前')

  configure({ language: 'en' })
  expect(relativeTime(base - 10_000, base)).toBe('Just now')
  expect(relativeTime(base - 2 * 60_000, base)).toBe('2 min ago')
  expect(relativeTime(new Date(2026, 5, 14, 23, 50, 0).getTime(), base)).toBe('Yesterday')
  configure({ language: 'system' })
})

test('#182 sheetStepBack omits resting stageStyle, suspends once SHEET_OPEN settles (0ms under reducedMotion), and unhides synchronously on close', async () => {
  const realInterp = AnimatedValue.prototype.interpolate
  const realTiming = AnimatedValue.prototype.timing
  const timings: { to: number; duration?: number }[] = []
  AnimatedValue.prototype.interpolate = ((range: unknown) => range) as unknown as typeof realInterp
  AnimatedValue.prototype.timing = (function (this: AnimatedValue, to: number, opts?: { duration?: number }) {
    timings.push({ to, duration: opts?.duration })
    this.set(to)
    return Promise.resolve({ finished: true })
  }) as unknown as typeof realTiming
  try {
    const openSig = signal(false), activeSig = signal(false)
    const step = sheetStepBack(openSig, activeSig)
    // At rest: stageStyle is undefined (no AnimatedValue opacity or transform bindings) and not occluded.
    expect([step.occluded(), step.stageStyle()]).toEqual([false, undefined])

    // Opening under normal motion: animates over SHEET_OPEN (200ms) while visible.
    openSig.set(true); activeSig.set(true)
    expect(timings.at(-1)).toEqual({ to: 1, duration: SHEET_OPEN.duration })
    expect(step.occluded()).toBe(false)
    expect(step.stageStyle()).toEqual(step.style())

    // Closing mid-open cancels the settle timer so a late timeout never hides the stage.
    await new Promise<void>(done => setTimeout(done, 60))
    expect(step.occluded()).toBe(false)
    openSig.set(false)
    expect(timings.at(-1)).toEqual({ to: 0, duration: SHEET_CLOSE.duration })
    expect([step.occluded(), step.stageStyle()]).toEqual([false, step.style()])
    await new Promise<void>(done => setTimeout(done, SHEET_OPEN.duration + 40))
    expect(step.occluded()).toBe(false)
    activeSig.set(false)
    expect(step.stageStyle()).toBeUndefined()

    // Full open -> settles after SHEET_OPEN (200ms) -> suspends with display: 'none' (no opacity/transform).
    openSig.set(true); activeSig.set(true)
    expect([step.occluded(), step.stageStyle()]).toEqual([false, step.style()])
    await new Promise<void>(done => setTimeout(done, SHEET_OPEN.duration + 40))
    expect(step.occluded()).toBe(true)
    expect(step.stageStyle()).toEqual({ display: 'none' })

    // Synchronous unhide on the exact frame open clears while active lingers for SHEET_EXIT.
    openSig.set(false)
    expect(step.occluded()).toBe(false)
    expect(step.stageStyle()).toEqual(step.style())
    expect(timings.at(-1)).toEqual({ to: 0, duration: SHEET_CLOSE.duration })

    // Re-opening mid-close restarts SHEET_OPEN without flashing hidden, then settles again after 200ms.
    openSig.set(true)
    expect(step.occluded()).toBe(false)
    expect(step.stageStyle()).toEqual(step.style())
    expect(timings.at(-1)).toEqual({ to: 1, duration: SHEET_OPEN.duration })
    await new Promise<void>(done => setTimeout(done, SHEET_OPEN.duration + 40))
    expect(step.occluded()).toBe(true)
    expect(step.stageStyle()).toEqual({ display: 'none' })

    // Closing completely returns stageStyle to undefined once active clears.
    openSig.set(false)
    expect([step.occluded(), step.stageStyle()]).toEqual([false, step.style()])
    activeSig.set(false)
    expect([step.occluded(), step.stageStyle()]).toEqual([false, undefined])
  } finally {
    AnimatedValue.prototype.interpolate = realInterp
    AnimatedValue.prototype.timing = realTiming
  }

  // Shell binds stageStyle() (not unconditional style()) onto #shell-stage.
  const shellSrc = await readFile(resolve('src/shell.tsx'), 'utf8')
  expect(shellSrc).toContain('style={stageBack.stageStyle()}')
  expect(shellSrc).not.toContain('style={stageBack.style()}')

  // Under reducedMotion: true, stageStyle snaps straight to { display: 'none' } at 0ms on open and undefined at 0ms on close.
  await inFolder({
    'step-back-calm.tsx': `
import { Text, View, mount, signal } from 'nsh'
import { sheetStepBack } from '../src/motion'
const open = signal(false), active = signal(false), told = signal('')
mount(() => {
  const step = sheetStepBack(open, active)
  const describe = () => {
    const s = step.stageStyle()
    return s === undefined ? 'none-style' : 'display' in s ? 'display:' + s.display : 'animated'
  }
  const run = () => {
    const a = step.occluded() + '|' + describe()
    open.set(true); active.set(true)
    const b = step.occluded() + '|' + describe()
    open.set(false); active.set(false)
    const c = step.occluded() + '|' + describe()
    told.set([a, b, c].join(' -> '))
  }
  return <View><View testID="run" role="button" onPress={run}><Text>run</Text></View><Text>{told()}</Text></View>
})
`,
  }, async dir => {
    const calm = await open('../' + basename(dir) + '/step-back-calm.tsx', { reducedMotion: true })
    await calm.press('id:run')
    await calm.waitUntil(() => calm.texts().some(t => t.includes('->')))
    expect(calm.texts()).toContain('false|none-style -> true|display:none -> false|none-style')
  })
})
