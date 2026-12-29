import { AnimatedValue, effect, reduceMotion, signal, untracked, windowSize } from 'nsh'
import { titleBar } from 'nsh/desktop'
import { chrome } from './chrome'; import { prefs } from './commands'; import { SPRING } from './motion'
export const SIDE_MIN = 224, SIDE_MAX = 520, PAGE_MIN = 420
export const sideCap = (winW = windowSize().width) =>
  winW > 0 ? Math.max(SIDE_MIN, Math.min(SIDE_MAX, Math.floor(winW * 0.42), winW - PAGE_MIN)) : SIDE_MAX
export const sideWidth = () => Math.min(prefs().sideWidth, sideCap())
// The files at the left and the outline at the right open and close in one smooth motion, and the page, its name, the
// find bar and the switch of the files move along at the same pace.
// A press lays the window out once, for where all ends. What is seen on the way are shifts the system draws by itself,
// with no layout and no script for a frame. All of them come from one value for each column, 0 while it is away and 1
// while it is there. It rides a spring without overshoot, so a press on the way turns it round where it is, at its
// speed. `off` is how far it still has to go: 0 at rest, whatever the widths are, so nothing is shifted then.
function column() { const value = new AnimatedValue(1), aim = new AnimatedValue(1)
  return { value, aim, off: value.sub(aim), there: signal(true), turn: 0 } }
const left = column(), right = column(), ink = new AnimatedValue(1)
// Whether a column is in the window: from the press that opens it until the motion that closes it has ended.
export const there = { files: () => left.there(), outline: () => right.there() }
// How far the switch of the files travels: from beside ≡ to the end of the files' bar.
const way = () => sideWidth() - 76 - (chrome.custom() ? 0 : titleBar().left)
const across = (translateX: ReturnType<typeof left.value.sub>) => ({ transform: [{ translateX }] })
// `wide` is the width of the outline. The text and its name are centered, so they move half of what a column takes.
export const shifts = {
  files: () => across(left.value.sub(1).mul(sideWidth())),
  outline: (wide: () => number) => across(right.value.sub(1).mul(-wide())),
  page: (wide: () => number) => across(left.off.mul(sideWidth() / 2).sub(right.off.mul(wide() / 2))),
  corner: (wide: () => number) => across(right.off.mul(-wide())),
  knob: () => across(left.off.mul(way())),
  // Text that wraps anew has its new lines at once, and they come up softly on the way.
  ink: () => ({ opacity: ink })
}
// `now` tells which columns are open and how wide the window is; `wraps` whether the change gives the text another
// width.
type Now = { files: boolean; outline: boolean; window: number }
export function moveColumns<T extends Now>(now: () => T, wraps: (was: T, next: T) => boolean) {
  function move(c: ReturnType<typeof column>, open: boolean, still: boolean) {
    const turn = ++c.turn, to = Number(open); c.aim.set(to)
    if (still) { c.value.set(to); c.there.set(open); return }
    c.there.set(true)
    c.value.spring(to, SPRING).then(() => { if (turn === c.turn) c.there.set(open) })
  }
  let was = untracked(now); move(left, was.files, true); move(right, was.outline, true)
  effect(() => { const next = now(), old = was; was = next
    const files = next.files !== old.files, outline = next.outline !== old.outline; if (!files && !outline) return
    // All is in its place at once where motion is reduced, and where it is the window that takes a column away.
    const still = untracked(reduceMotion) || next.window !== old.window
    if (files) move(left, next.files, still); if (outline) move(right, next.outline, still)
    if (!still && wraps(old, next)) { ink.set(0.3); ink.timing(1, { duration: 200, easing: 'easeOut' }) } })
}
