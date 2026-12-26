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
export const LEAVES = 120, SHUTS = 150, POPOVER_EXIT = 110
export const MENU_OPEN = { duration: 220, easing: [0.22, 1, 0.36, 1] as [number, number, number, number] } as const
export const MENU_CLOSE = { duration: 150, easing: 'easeIn' as const } as const
export const POPOVER_OPEN = { duration: 180, easing: [0.22, 1, 0.36, 1] as [number, number, number, number] } as const
export const POPOVER_CLOSE = { duration: POPOVER_EXIT, easing: 'easeIn' as const } as const
// A menu enters and leaves on a single composite layer (scale, vertical shift and opacity together), reversing cleanly
// if interrupted, and jumping at once where the system asks for less motion.
export function menuMotion(leaving: () => boolean, up: () => boolean = () => false) {
  const calm = untracked(reduceMotion), progress = new AnimatedValue(calm ? 1 : 0)
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] })
  const down = progress.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] })
  const lift = progress.interpolate({ inputRange: [0, 1], outputRange: [6, 0] })
  effect(() => { const goes = leaving(), still = reduceMotion()
    untracked(() => { if (still) { progress.set(goes ? 0 : 1); return }
      progress.timing(goes ? 0 : 1, goes ? MENU_CLOSE : MENU_OPEN) }) })
  return { progress, style: () => ({ opacity: progress, transform: [{ translateY: up() ? lift : down }, { scale }] }) }
}
// A floating bar, card or toast enters and leaves on a single composite layer with a subtle 5pt directional drift
// (`up`: rising from +5pt above its anchor or the window foot; otherwise dropping from -5pt below), paired with a
// gentle scale and opacity fade, reversing cleanly if interrupted and snapping under reduced motion.
export function popoverMotion(leaving: () => boolean = () => false, up: () => boolean = () => true) {
  const calm = untracked(reduceMotion), progress = new AnimatedValue(calm ? 1 : 0)
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] })
  const down = progress.interpolate({ inputRange: [0, 1], outputRange: [-5, 0] })
  const lift = progress.interpolate({ inputRange: [0, 1], outputRange: [5, 0] })
  effect(() => { const goes = leaving(), still = reduceMotion()
    untracked(() => { if (still) { progress.set(goes ? 0 : 1); return }
      progress.timing(goes ? 0 : 1, goes ? POPOVER_CLOSE : POPOVER_OPEN) }) })
  return { progress, style: () => ({ opacity: progress, transform: [{ translateY: up() ? lift : down }, { scale }] }) }
}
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
export const glideTo = curve(200, 0.4, 0, 0.2, 1), opens = curve(220, 0.22, 1, 0.36, 1), closes = curve(150, 0.4, 0, 1, 1)
export const quick = { type: 'spring', stiffness: 1218, damping: 70, mass: 1 } as const
