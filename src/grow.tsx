import { View, cleanup, effect, reduceMotion, signal, untracked, type JSX, type ViewRef } from 'nsh'
import { menuMotion, steady } from './motion'
type Size = { width: number; height: number }
// Whether a list is what another one was, with some of its rows gone.
export const lessOf = (old: readonly unknown[], now: readonly unknown[]) => { let at = -1
  return now.every(row => (at = old.indexOf(row, at + 1)) >= 0) }
// For the overlay itself: what lies beside the card takes its own presses, and all of it does once the card is going.
export const through = (leaving: () => boolean) => ({ pointerEvents: leaving() ? 'none' : 'box-none' }) as const
// A card in an overlay that appears and leaves on a single composite layer (scale, translateY and opacity in unison,
// with no layout-dimension clipping and no delayed inner fade). On a Mac and on Linux an overlay is a window of its own
// that does not follow a motion, so round the card is a box that stays at the largest size while dynamic height changes
// settle.
export function Grow(p: { id: string; class: string; wide: number; tall: () => number; rows?: () => readonly unknown[]
  from?: Size; up?: () => boolean; right?: () => boolean; leaving: () => boolean; sync?: boolean; back?: boolean; role?: 'menu'; label?: string
  children: JSX.Element }) {
  const size = signal(untracked(p.tall)), room = signal(untracked(size)), motion = menuMotion(p.leaving, p.up)
  let box: ViewRef | undefined, rows = untracked(() => p.rows?.()) ?? [], frame = 0
  let rest: ReturnType<typeof setTimeout> | undefined
  const next = (act: () => void) => { cancelAnimationFrame(frame); frame = requestAnimationFrame(act) }
  const edge = () => `${p.up?.() ? 'bottom-0' : 'top-0'} ${p.right?.() ? 'right-0' : 'left-0'}`
  const origin = () => `${p.up?.() ? 'bottom' : 'top'} ${p.right?.() ? 'right' : 'left'}`
  cleanup(() => { cancelAnimationFrame(frame); clearTimeout(rest) })
  const fit = () => { const tall = untracked(p.tall), still = untracked(reduceMotion)
    if (!still) box?.animateLayout(steady); size.set(tall)
    clearTimeout(rest)
    if (still || tall > untracked(room)) room.set(tall); else rest = setTimeout(() => room.set(tall), 400) }
  // Rows that stay glide to their places as others go. Where some come, or change places, they would pass through each
  // other: they are there at once, and only the edge follows them.
  effect(() => { const tall = p.tall(), now = p.rows?.() ?? [], old = rows; rows = now; untracked(() => {
    if (tall === size() && now === old) return
    if (p.sync || lessOf(old, now)) fit(); else next(() => { if (untracked(p.tall) !== untracked(size)) fit() }) }) })
  return <View style={{ width: p.wide, height: room(), pointerEvents: p.leaving() ? 'none' : 'box-none' }}>
    <View testID={p.id} ref={node => { box = node }} role={p.role} accessibilityLabel={p.label}
      accessibilityElementsHidden={p.leaving()} class={`${p.class} absolute overflow-hidden ${edge()}`}
      style={{ width: p.wide, height: size(), transformOrigin: origin(), ...motion.style() }}>
      <View class={`absolute ${edge()}`} style={{ width: p.wide - 2, height: size() - 2 }}>
        {p.children}</View>
    </View>
  </View>
}
