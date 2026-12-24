// How things of the interface move, for all that move: at the pace of the columns, or quicker where a key was pressed.
// Whatever uses these goes to its place at once where the system asks for less motion.
export const SPRING = { stiffness: 484, damping: 44, mass: 1 }
// The transition of `animateLayout` for an edge that follows what was typed.
export const quick = { type: 'spring', stiffness: 1218, damping: 70, mass: 1 } as const
