import { computed } from 'nsh'
import { expect, test } from 'nsh/test'
import { look, prefs } from '../src/commands'
import { FORMULA_FRAME_BYTES, FORMULA_FRAME_CACHE, displayScale, formula, formulaFrame, formulaFrameLayouts,
  formulaFrames, formulas, loadMath } from '../src/diagram'
import { HIGHLIGHT_CACHE, HIGHLIGHT_CACHE_BYTES, createHighlighter } from '../src/highlight'
import { MEASURE_CACHE_BYTES, MEASURE_CACHE_COUNT, clearMeasureCache, guessTextWidth, measure,
  measureCacheStats, measureRaw } from '../src/measure'

test('diagram.formula lazy-loads src/math on demand and strips MathBox AST from cached entries', async () => {
  formulas.clear()
  // Empty and oversized inputs fail synchronously without triggering or waiting on math engine load.
  const empty = formula('   ', false, 'light', 16)
  expect([empty.ok, !empty.ok && !!empty.waiting]).toEqual([false, false])
  const tooLong = formula('x'.repeat(8193), false, 'light', 16)
  expect([tooLong.ok, !tooLong.ok && !!tooLong.waiting]).toEqual([false, false])
  // Before loadMath() settles, the first real formula returns a waiting placeholder and is not cached.
  const early = formula('a^2 + b^2 = c^2', true, 'light', 18)
  expect(!early.ok && !!early.waiting).toBe(true)
  expect(formulas.size).toBe(2)
  await loadMath()
  const drawn = formula('a^2 + b^2 = c^2', true, 'light', 18)
  expect(drawn.ok).toBe(true)
  if (!drawn.ok) throw Error(drawn.error)
  // Cached entry retains SVG and geometry only — never the heavy MathBox AST.
  expect('box' in drawn).toBe(false)
  expect([drawn.width > 0, drawn.height > 0, drawn.baseline > 0, drawn.svg.startsWith('<svg')]).toEqual([true, true, true, true])
  // Subsequent call hits the cache directly.
  expect(formula('a^2 + b^2 = c^2', true, 'light', 18)).toBe(drawn)
})

test('canvas and SVG use the same metrics and reject the same broken TeX', async () => {
  const math = await loadMath()
  const samples = ['\\mathbf{x}', 'b^\\top(x-cb)=0', '\\sqrt{\\frac{1}{2}}', '\\frac{a',
    '\\mathrm{MSE}=\\frac{1}{n}\\sum_{i=1}^{n}(\\hat{y}_i-y_i)^2']
  for (const display of [false, true]) for (const size of [13, 19, 28]) for (const tex of samples) {
    const frame = math.frameMath(tex, display, size), svg = formula(tex, display, 'light', size)
    if (frame.ok && svg.ok) {
      expect([frame.width, frame.height, frame.baseline]).toEqual([svg.width, svg.height, svg.baseline])
    } else expect(frame).toEqual(svg)
  }
})

test('formulaFrame reuses cached MathBox frames within count/byte bounds, handles >256-char formulas, and never re-layouts on theme switch', async () => {
  await loadMath()
  formulaFrames.clear()
  const before = formulaFrameLayouts()
  // Repeated identical formula (50x) parses and lays out only once.
  const first = formulaFrame('\\mathbf{x}', false, 19)
  expect(first.ok).toBe(true)
  for (let i = 0; i < 49; i++) expect(formulaFrame('\\mathbf{x}', false, 19)).toBe(first)
  expect(formulaFrameLayouts()).toBe(before + 1)
  expect(formulaFrames.size).toBe(1)
  expect(formulaFrames.bytes).toBeGreaterThan(96)

  // Formulas longer than 256 chars (up to 8 KiB) still use cached Canvas frames without a 256-char cliff.
  const longTex = Array(40).fill('x_i+y_i').join('+')
  expect(longTex.length).toBeGreaterThan(256)
  const longFrame = formulaFrame(longTex, false, 19)
  expect(longFrame.ok && 'box' in longFrame).toBe(true)
  expect(formulaFrame(longTex, false, 19)).toBe(longFrame)

  // Theme switches change look() but trigger ZERO formulaFrame re-evaluations or TeX re-layouts.
  const prevPrefs = prefs()
  try {
    let reactiveRuns = 0
    const reactive = computed(() => { reactiveRuns++; return formulaFrame('\\mathbf{b}^\\top\\mathbf{x}', false, 19) })
    expect(reactive().ok).toBe(true)
    const layoutsAfterInit = formulaFrameLayouts(), runsAfterInit = reactiveRuns
    for (const appearance of ['light', 'dark', 'kami', 'light'] as const) {
      prefs.set({ ...prevPrefs, appearance })
      expect(look()).toBe(appearance)
      expect(reactive().ok).toBe(true)
    }
    expect(formulaFrameLayouts()).toBe(layoutsAfterInit)
    expect(reactiveRuns).toBe(runsAfterInit)
  } finally {
    prefs.set(prevPrefs)
  }

  // LRU count & byte bounds are enforced strictly.
  formulaFrames.clear()
  for (let i = 0; i < FORMULA_FRAME_CACHE + 25; i++) formulaFrame(`x_{${i}}`, false, 16)
  expect(formulaFrames.size).toBe(FORMULA_FRAME_CACHE)
  expect(formulaFrames.bytes).toBeLessThanOrEqual(FORMULA_FRAME_BYTES)

  // displayScale clamps cleanly to 1..3 in half-step ceilings.
  expect([displayScale(0.75), displayScale(1), displayScale(1.25), displayScale(1.5),
    displayScale(1.75), displayScale(2), displayScale(2.5), displayScale(3), displayScale(4)])
    .toEqual([1, 1, 1.5, 1.5, 2, 2, 2.5, 3, 3])
})

test('shared measure() and measureRaw() support editor stacks, explicit families, and count/byte LRU bounds', () => {
  clearMeasureCache()
  expect(measureCacheStats()).toEqual({ size: 0, bytes: 0, maxCount: MEASURE_CACHE_COUNT, maxBytes: MEASURE_CACHE_BYTES })
  expect([measure('', { size: 14 }), measureRaw('', 14, 'sans-serif')]).toEqual([0, 0])
  const latin = measure('Hello World', { size: 14 })
  const cjk = measure('中文排版测试', { size: 14 })
  const mono = measure('const x = 1', { size: 11, mono: true })
  const bold = measure('Heading', { size: 16, weight: 700, serif: true })
  const custom = measure('Custom', { size: 12, family: '"Inter", sans-serif' })
  expect([latin > 0, cjk > 0, mono > 0, bold > 0, custom > 0]).toEqual([true, true, true, true, true])
  expect(guessTextWidth('中', { size: 16 })).toBe(16)
  expect(guessTextWidth('Hello', { size: 14, weight: 700 })).toBeGreaterThan(guessTextWidth('Hello', { size: 14 }))
  const afterBasic = measureCacheStats()
  expect(afterBasic.size).toBe(5)
  expect(afterBasic.bytes).toBeGreaterThan(0)
  // Cache hit does not increase entry count or byte footprint.
  expect(measure('Hello World', { size: 14 })).toBe(latin)
  expect(measureCacheStats()).toEqual(afterBasic)
  // Oversized text whose key exceeds MEASURE_CACHE_BYTES is measured without entering the cache.
  const huge = 'a'.repeat((MEASURE_CACHE_BYTES >> 1) + 128)
  expect(measure(huge, { size: 12 })).toBeGreaterThan(0)
  expect(measureCacheStats().size).toBe(afterBasic.size)
  expect(measureCacheStats().bytes).toBeLessThanOrEqual(MEASURE_CACHE_BYTES)
  // Byte-budget eviction caps retained bytes well before reaching MEASURE_CACHE_COUNT entries.
  clearMeasureCache()
  const chunk = '字'.repeat(4000) // ~8 KiB key per entry
  for (let i = 0; i < 200; i++) measure(`${i}:${chunk}`, { size: 14 })
  const stats = measureCacheStats()
  expect(stats.bytes).toBeLessThanOrEqual(MEASURE_CACHE_BYTES)
  expect(stats.size).toBeLessThan(200)
  expect(stats.size).toBeGreaterThan(0)
  clearMeasureCache()
  expect(measureCacheStats().size).toBe(0)
})

test('createHighlighter enforces both entry-count and byte budgets with LRU eviction', () => {
  expect([HIGHLIGHT_CACHE, HIGHLIGHT_CACHE_BYTES]).toEqual([256, 4 << 20])
  // Small byte cap: 16 KiB budget evicts oldest blocks well before reaching 256 entries.
  const decorate = createHighlighter(Infinity, () => false, 256, 16384)
  const block = (n: number) => `const v${n} = ${n}\n`.repeat(40)
  for (let i = 0; i < 20; i++) decorate([{ pos: 0, text: block(i), language: 'ts' }])
  expect(decorate.cacheBytes()).toBeLessThanOrEqual(16384)
  expect(decorate.cacheSize()).toBeGreaterThan(0)
  expect(decorate.cacheSize()).toBeLessThan(20)
  // Most recent block is still cached (zero new scans); oldest evicted block triggers a fresh scan.
  const scansBefore = decorate.scans
  decorate([{ pos: 0, text: block(19), language: 'ts' }])
  expect(decorate.scans).toBe(scansBefore)
  decorate([{ pos: 0, text: block(0), language: 'ts' }])
  expect(decorate.scans).toBe(scansBefore + 1)
  // A single block larger than the byte cap is still highlighted without being cached or evicting smaller entries.
  const tiny = createHighlighter(Infinity, () => false, 16, 256)
  tiny([{ pos: 0, text: 'let a = 1', language: 'ts' }])
  const beforeHuge = tiny.cacheSize()
  const res = tiny([{ pos: 0, text: 'const longName = 12345\n'.repeat(30), language: 'ts' }])
  expect(res.length).toBeGreaterThan(0)
  expect(tiny.cacheSize()).toBe(beforeHuge)
  expect(tiny.cacheBytes()).toBeLessThanOrEqual(256)
})
