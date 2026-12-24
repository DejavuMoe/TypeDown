import { View, cleanup, effect, reduceMotion, signal, untracked, type JSX, type ViewRef } from 'nsh'
import { closes, opens, steady } from './motion'
type Size = { width: number; height: number }
// Whether a list is what another one was, with some of its rows gone.
export const lessOf = (old: readonly unknown[], now: readonly unknown[]) => { let at = -1
  return now.every(row => (at = old.indexOf(row, at + 1)) >= 0) }
// For the overlay itself: what lies beside the card takes its own presses, and all of it does once the card is going.
export const through = (leaving: () => boolean) => ({ pointerEvents: leaving() ? 'none' : 'box-none' }) as const
// A card in an overlay that comes out of what it belongs to: down from the line it hangs under, or up from it where
// there is no room below, and from the corner at the button that opened it when it starts as small as one. What is in
// it is laid out once, at its full size, and stands still while the edges move. On a Mac and on Linux an overlay is a
// window of its own that does not follow a motion, so round the card is a box that is always as large as it will be.
export function Grow(p: { id: string; class: string; wide: number; tall: () => number; rows?: () => readonly unknown[]
  from: Size; up?: () => boolean; right?: () => boolean; leaving: () => boolean; back?: boolean; role?: 'menu'; label?: string
  children: JSX.Element }) {
  const open = signal(untracked(reduceMotion)), size = signal(untracked(p.tall)), room = signal(untracked(size))
  let box: ViewRef | undefined, rows = untracked(() => p.rows?.()) ?? [], shown = untracked(open), frame = 0
  let rest: ReturnType<typeof setTimeout> | undefined
  const next = (act: () => void) => { cancelAnimationFrame(frame); frame = requestAnimationFrame(act) }
  const edge = () => `${p.up?.() ? 'bottom-0' : 'top-0'} ${p.right?.() ? 'right-0' : 'left-0'}`
  cleanup(() => { cancelAnimationFrame(frame); clearTimeout(rest) })
  const show = () => { if (untracked(p.leaving) || untracked(open)) return
    shown = true; box?.animateLayout(opens); open.set(true) }
  next(show)
  const fit = () => { const tall = untracked(p.tall); if (untracked(open)) box?.animateLayout(steady); size.set(tall)
    clearTimeout(rest); if (tall > untracked(room)) room.set(tall); else rest = setTimeout(() => room.set(tall), 400) }
  // Rows that stay glide to their places as others go. Where some come, or change places, they would pass through each
  // other: they are there at once, and only the edge follows them.
  effect(() => { const tall = p.tall(), now = p.rows?.() ?? [], old = rows; rows = now; untracked(() => {
    if (tall === size() && now === old) return
    if (lessOf(old, now)) fit(); else next(() => { show(); if (untracked(p.tall) !== untracked(size)) fit() }) }) })
  // On its way out it can be called back, and turns round where it is.
  effect(() => { const leaves = p.leaving(); untracked(() => { if (!p.back || !shown || leaves !== open()) return
    box?.animateLayout(leaves ? closes : opens); open.set(!leaves) }) })
  return <View style={{ width: p.wide, height: room(), pointerEvents: p.leaving() ? 'none' : 'box-none' }}>
    <View testID={p.id} ref={node => { box = node }} role={p.role} accessibilityLabel={p.label}
      accessibilityElementsHidden={p.leaving()} class={`${p.class} absolute overflow-hidden transition-opacity
        ${p.back ? 'duration-[60ms] delay-[70ms]' : 'duration-100'} motion-reduce:transition-none ${edge()} ${p.leaving() ?
        'opacity-0' : ''}`}
      style={{ width: open() ? p.wide : p.from.width, height: open() ? size() : p.from.height }}>
      {/* From a button nothing in it could be read before the card is mostly open, so it comes up a moment later. */}
      <View class={`absolute ${edge()} ${!p.back ? '' : `transition-opacity motion-reduce:transition-none ${open() ?
        'duration-100 delay-[60ms]' : 'duration-[50ms] opacity-0'}`}`} style={{ width: p.wide - 2, height: size() - 2 }}>
        {p.children}</View>
    </View>
  </View>
}
