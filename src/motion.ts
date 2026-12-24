import { AnimatedValue, reduceMotion, untracked } from 'nsh'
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
export const steady = { type: 'spring', ...SPRING } as const
export const glideTo = { type: 'bezier', bezier: [0.4, 0, 0.2, 1] as [number, number, number, number], duration: 200 } as const
export const quick = { type: 'spring', stiffness: 1218, damping: 70, mass: 1 } as const
