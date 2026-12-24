import { AnimatedValue, cleanup, effect, reduceMotion, signal, untracked } from 'nsh'
// How things of the interface move, for all that move: at the pace of the columns, or quicker where a key was pressed.
// Whatever uses these goes to its place at once where the system asks for less motion.
export const SPRING = { stiffness: 484, damping: 44, mass: 1 }
// Another page, or the other view of one, comes up from faint ink, and from the side its row lies on in the lists.
// While a key is held down one page follows another faster than that, and each is there at once.
const HELD = 120
export function pageTurn() {
  const ink = new AnimatedValue(1), way = new AnimatedValue(0); let last = 0
  return { style: { opacity: ink, transform: [{ translateY: way }] }, turn(side: number) {
    const held = Date.now() - last < HELD; last = Date.now()
    if (held || untracked(reduceMotion)) { ink.set(1); way.set(0); return }
    ink.set(0.3); ink.timing(1, { duration: 160, easing: 'easeOut' })
    if (side) { way.set(side * 8); way.spring(0, SPRING) } } }
}
// What goes is drawn for `time` more, on its way out. What comes meanwhile takes its place at once.
export function lingers<T>(now: () => T | undefined, time: number) {
  const kept = signal(untracked(now)); let timer: ReturnType<typeof setTimeout> | undefined; cleanup(() => clearTimeout(timer))
  effect(() => { const next = now(); clearTimeout(timer)
    if (next !== undefined || untracked(reduceMotion)) kept.set(next); else timer = setTimeout(() => kept.set(undefined), time) })
  return kept
}
// A bar that comes down from the upper edge of the page and goes back up to it, turning round where it is when it is
// asked for again on its way.
export const LEAVES = 120, SHUTS = 130
export function hangs(leaving: () => boolean) {
  const calm = untracked(reduceMotion), ink = new AnimatedValue(calm ? 1 : 0), way = new AnimatedValue(calm ? 0 : -12)
  effect(() => { const goes = leaving(); if (untracked(reduceMotion)) return
    const time = { duration: goes ? LEAVES : 150, easing: goes ? 'easeIn' : 'easeOut' } as const
    ink.timing(goes ? 0 : 1, time); way.timing(goes ? -12 : 0, time) })
  return { opacity: ink, transform: [{ translateY: way }] }
}
// The transitions of `animateLayout`. A column, or rows that close up: `steady`. An edge that follows what was typed:
// `quick`. A mark that goes to another row: `glideTo`. A card that opens out of a button or a line, and goes back.
const curve = (duration: number, ...bezier: [number, number, number, number]) => ({ type: 'bezier', bezier, duration }) as const
export const steady = { type: 'spring', ...SPRING } as const
export const glideTo = curve(200, 0.4, 0, 0.2, 1), opens = curve(180, 0.32, 0.72, 0, 1), closes = curve(130, 0.4, 0, 0.2, 1)
export const quick = { type: 'spring', stiffness: 1218, damping: 70, mass: 1 } as const
