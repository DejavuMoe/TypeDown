import { expect, test } from 'nsh/test'
import { pagePlace, sourcePlace } from '../src/place'
type Page = Parameters<typeof pagePlace>; type Source = Parameters<typeof sourcePlace>[0]
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

// A page of numbered lines, `tall` points each, in a view of 600 points.
function page(caret: number) {
  const state = { tall: 20, revision: 1, head: caret, laid: true, scrolls: [] as number[], near: [] as number[] }
  const view = { extent: { top: 1000, height: 600, content: 20000 } } as NonNullable<Page[1]> & { extent: { top: number } }
  view.ref = { setScrollOffset: ({ y }: { y: number }) => { state.scrolls.push(y); view.extent.top = y },
    scrollToPosition: (pos: number) => { state.near.push(pos); state.laid = true } } as never
  const editor = { isDisposed: false, state: {}, get revision() { return state.revision }, get selection() { return { head: state.head } },
    coordsAtPos: (pos: number) => state.laid ? { y: pos * state.tall } : null,
    posAtCoords: ({ y }: { y: number }) => Math.floor(y / state.tall) } as unknown as Page[0]
  return { state, view, place: pagePlace(editor, view) }
}
test('the line of the caret stays where it is in the window while the text wraps anew', () => {
  const { state, view, place } = page(60)
  // The caret's line is 200 points down the view. Lines half as tall again would push it to 800.
  place.hold(); state.tall = 30; place.settle()
  expect(60 * 30 - view.extent.top).toBe(200)
  // Back at the first width the page is where it was, however often it goes to and fro.
  for (const tall of [20, 45, 20, 30, 20]) { place.hold(); state.tall = tall; place.settle() }
  expect([view.extent.top, 60 * 20 - view.extent.top]).toEqual([1000, 200])
})
test('with the caret out of sight a line in the upper part of the page is the one that stays', () => {
  const { state, view, place } = page(5)
  place.hold(); state.tall = 30; place.settle()
  // 1000 + 120 points down is line 56.
  expect(56 * 30 - view.extent.top).toBe(120)
  // The reader scrolls: another line is read now, and that one is kept with the next change.
  place.free(); view.extent.top = 3000; place.hold(); state.tall = 20; place.settle()
  expect(104 * 20 - view.extent.top).toBe(120)
  // One that is not laid out yet is brought near first, and to its place with the layout after that.
  place.hold(); state.laid = false; state.tall = 40; place.settle()
  expect(state.near).toEqual([104])
  place.settle()
  expect(104 * 40 - view.extent.top).toBe(120)
})
test('a page at its top stays at its top, and what is laid out long after a change moves nothing', async () => {
  const { state, view, place } = page(3)
  view.extent.top = 0; place.hold(); state.tall = 30; place.settle()
  expect(state.scrolls).toEqual([])
  view.extent.top = 1000; place.hold(); await pause(340); state.tall = 20; place.settle()
  expect(state.scrolls).toEqual([])
})
test('the source keeps its line the same way, looked up when it came to rest', async () => {
  const state = { tall: 20, top: 1000 }, view: Source = {}
  view.ref = { visibleRange: async () => ({ start: { line: Math.floor(state.top / state.tall), column: 0 },
      end: { line: Math.floor((state.top + 600) / state.tall), column: 0 } }),
    scrollOffset: async () => ({ x: 0, y: state.top }), setScrollOffset: ({ y }: { y: number }) => { state.top = y },
    rangeBounds: async ({ start }: { start: { line: number } }) =>
      [{ bounds: { origin: { x: 0, y: start.line * state.tall - state.top } } }] } as never
  const place = sourcePlace(view)
  place.rest!(); await pause(20)
  place.hold(); state.tall = 30; place.settle(); await pause(60)
  expect(state.top).toBe(1500)
  place.hold(); state.tall = 20; place.settle(); await pause(60)
  expect(state.top).toBe(1000)
  // The caret's line is the one that stays while it is in sight.
  view.selections = [{ head: { line: 60, column: 4 } }]; await pause(320); place.rest!(); await pause(20)
  place.hold(); state.tall = 30; place.settle(); await pause(60)
  expect(60 * 30 - state.top).toBe(200)
})
