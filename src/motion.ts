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
export function lingers<T>(now: () => T | undefined, time: number | (() => number)) {
  const kept = signal(untracked(now)); let timer: ReturnType<typeof setTimeout> | undefined; cleanup(() => clearTimeout(timer))
  effect(() => { const next = now(), ms = typeof time === 'function' ? untracked(time) : time; clearTimeout(timer)
    if (next !== undefined || ms <= 0 || untracked(reduceMotion)) kept.set(next); else timer = setTimeout(() => kept.set(undefined), ms) })
  return kept
}
// A bar that comes down from the upper edge of the page and goes back up to it, turning round where it is when it is
// asked for again on its way.
export const LEAVES = 120, SHUTS = 150, POPOVER_EXIT = 110, SHEET_EXIT = 150
export const MENU_OPEN = { duration: 220, easing: [0.22, 1, 0.36, 1] as [number, number, number, number] } as const
export const MENU_CLOSE = { duration: 150, easing: 'easeIn' as const } as const
export const POPOVER_OPEN = { duration: 180, easing: [0.22, 1, 0.36, 1] as [number, number, number, number] } as const
export const POPOVER_CLOSE = { duration: POPOVER_EXIT, easing: 'easeIn' as const } as const
export const SHEET_OPEN = { duration: 200, easing: [0.22, 1, 0.36, 1] as [number, number, number, number] } as const
export const SHEET_CLOSE = { duration: SHEET_EXIT, easing: 'easeIn' as const } as const
export const LINK_MORPH_POINTER = 200, LINK_MORPH_KEYBOARD = 150, LINK_MORPH_EXIT = 160
export const LINK_MORPH_EASING = [0.22, 1, 0.36, 1] as [number, number, number, number]
export const STATUS_SHIFT = -5
// A full-window sheet (such as Preferences) enters and leaves on a single composite layer with restrained opacity,
// subtle 8pt lift and 0.985→1 scale, reversing cleanly if interrupted and snapping immediately under reduced motion.
export function sheetMotion(leaving: () => boolean) {
  const calm = untracked(reduceMotion), progress = new AnimatedValue(calm ? 1 : 0)
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.985, 1] })
  const lift = progress.interpolate({ inputRange: [0, 1], outputRange: [8, 0] })
  effect(() => { const goes = leaving(), still = reduceMotion()
    untracked(() => { if (still) { progress.set(goes ? 0 : 1); return }
      progress.timing(goes ? 0 : 1, goes ? SHEET_CLOSE : SHEET_OPEN) }) })
  return { progress, style: () => ({ opacity: progress, transform: [{ translateY: lift }, { scale }] }) }
}
// Composite step-back for the underlying writing workspace while a full-window sheet (Preferences) rises over it:
// scales 1 → 0.985 and dims 1 → 0.72 in lockstep with SHEET_OPEN / SHEET_CLOSE, snapping in 0ms under reduced motion.
// Once the entrance settles behind the opaque sheet, `occluded()` flips true so `#shell-stage` suspends rendering
// (`display: 'none'`), unhiding synchronously on the frame `open()` clears so the step-forward reveal has zero blank frames.
// At rest (`!active()`), `stageStyle()` returns `undefined` so `#shell-stage` carries no animated style bindings.
export function sheetStepBack(open: () => boolean, active: () => boolean = open) {
  const initial = untracked(open)
  const progress = new AnimatedValue(initial ? 1 : 0)
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.985] })
  const opacity = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.72] })
  const settledGen = signal(initial ? 1 : -1)
  let gen = initial ? 1 : 0, was = initial, calmSettled = initial
  let timer: ReturnType<typeof setTimeout> | undefined
  const clear = () => { clearTimeout(timer); timer = undefined }
  cleanup(clear)
  effect(() => {
    const now = open(), still = reduceMotion()
    if (now === was) {
      if (still) {
        clear()
        calmSettled = now
        untracked(() => progress.set(now ? 1 : 0))
      }
      return
    }
    was = now
    clear()
    gen++
    untracked(() => {
      if (still) {
        calmSettled = now
        progress.set(now ? 1 : 0)
        return
      }
      calmSettled = false
      if (now) {
        const current = gen
        progress.timing(1, SHEET_OPEN)
        timer = setTimeout(() => {
          timer = undefined
          if (current === gen && untracked(open)) settledGen.set(current)
        }, SHEET_OPEN.duration)
      } else {
        progress.timing(0, SHEET_CLOSE)
      }
    })
  })
  const occluded = () => open() && (reduceMotion() || calmSettled || settledGen() === gen)
  const style = () => ({ opacity, transform: [{ scale }] })
  const stageStyle = () => occluded() ? { display: 'none' as const } : active() ? style() : undefined
  return { progress, occluded, style, stageStyle }
}
// Two-stage inner cross-dissolve for morphing SelectionBar (224×36) ↔ LinkCard (440×40): non-link format buttons fade
// out in the first 25%, the leading link icon stays anchored throughout, and URL input + actions reveal after 45%.
export function linkMorphMotion(leaving: () => boolean, duration: () => number) {
  const calm = untracked(reduceMotion), progress = new AnimatedValue(calm ? 1 : 0)
  const toolsOpacity = progress.interpolate({ inputRange: [0, 0.25], outputRange: [1, 0] })
  const fieldsOpacity = progress.interpolate({ inputRange: [0.45, 1], outputRange: [0, 1] })
  effect(() => {
    const goes = leaving(), still = reduceMotion(), ms = duration()
    untracked(() => {
      if (still) { progress.set(goes ? 0 : 1); return }
      progress.timing(goes ? 0 : 1, { duration: goes ? LINK_MORPH_EXIT : ms, easing: LINK_MORPH_EASING })
    })
  })
  return { progress, toolsOpacity, fieldsOpacity }
}
// Subtle vertical drift (-5pt) when lower-right Status yields to or returns from Toast / BusyTask.
export function statusMotion(yielding: () => boolean) {
  const drift = new AnimatedValue(untracked(yielding) ? STATUS_SHIFT : 0)
  let was = untracked(yielding)
  effect(() => {
    const away = yielding(), still = reduceMotion()
    if (away === was && !still) return
    was = away
    untracked(() => {
      if (still) { drift.set(away ? STATUS_SHIFT : 0); return }
      drift.timing(away ? STATUS_SHIFT : 0, away ? POPOVER_CLOSE : POPOVER_OPEN)
    })
  })
  return { drift, style: () => ({ transform: [{ translateY: drift }] }) }
}
// Continuous, non-linear progress motion for downloads and multi-step exports: retargets mid-flight via a critically
// damped spring (preserving velocity with zero overshoot), creeps asymptotically below 100% across slow intervals on
// the native UI thread, glides cleanly to 100% on completion, and snaps at once under reduced motion.
export const PROGRESS_SPRING = { stiffness: 180, damping: 27, mass: 1 } as const
export const PROGRESS_FINISH = { stiffness: 260, damping: 32, mass: 1 } as const
export const PROGRESS_CREEP_CAP = 0.95
export const PROGRESS_CREEP_DELAY = 280
export const PROGRESS_CREEP_DURATION = 4200
export const PROGRESS_CREEP_EASING = [0.08, 0.82, 0.18, 1] as [number, number, number, number]
const clamp01 = (n: number) => Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0
export function progressCeiling(ratio: number, step: number) {
  const clamped = clamp01(ratio)
  if (clamped >= 1) return 1
  const lead = Math.min(0.18, Math.max(0.06, step * 0.65))
  return Math.min(PROGRESS_CREEP_CAP, clamped + lead)
}
export function progressMotion(target: () => number) {
  const initial = clamp01(untracked(target)), calm = untracked(reduceMotion)
  const start = calm || initial >= 1 ? initial : 0
  const value = new AnimatedValue(start)
  let run = 0, alive = true, lastRaw = initial, step = initial > 0 && initial < 1 ? initial : 0.12
  let floor = start, creepFrom = 0, creepTo = 0, creepAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const stopTimer = () => { clearTimeout(timer); timer = undefined }
  cleanup(() => { alive = false; run++; stopTimer() })
  function estimatedCreep(now = Date.now()) {
    if (!creepAt || creepTo <= creepFrom) return floor
    const u = Math.min(1, Math.max(0, (now - creepAt) / PROGRESS_CREEP_DURATION))
    return creepFrom + (creepTo - creepFrom) * (1 - Math.pow(1 - u, 3.2))
  }
  function startCreep(gen: number, from: number, raw: number) {
    if (!alive || gen !== run || untracked(reduceMotion) || raw >= 1) return
    const ceiling = progressCeiling(raw, step)
    if (ceiling <= from + 0.004) return
    creepFrom = from; creepTo = ceiling; creepAt = Date.now()
    value.timing(ceiling, { duration: PROGRESS_CREEP_DURATION, easing: PROGRESS_CREEP_EASING })
      .then(({ finished }) => { if (finished && gen === run) { floor = ceiling; creepAt = 0 } })
  }
  function drive(raw: number, first = false) {
    const gen = ++run; stopTimer()
    if (reduceMotion()) {
      creepAt = 0; floor = raw; lastRaw = raw; step = raw > 0 && raw < 1 ? raw : 0.12
      value.set(raw); return
    }
    if (raw < lastRaw || raw === 0 && floor > 0) {
      creepAt = 0; floor = 0; lastRaw = 0; step = raw > 0 && raw < 1 ? raw : 0.12
      value.set(0)
      if (raw === 0) {
        timer = setTimeout(() => startCreep(gen, 0, 0), PROGRESS_CREEP_DELAY)
        return
      }
    }
    const visual = Math.max(floor, estimatedCreep())
    creepAt = 0
    if (raw > lastRaw && raw < 1) {
      const delta = raw - lastRaw
      if (delta >= 0.005) step = delta
    }
    lastRaw = raw
    if (raw >= 1) {
      floor = 1
      if (first && start >= 1) { value.set(1); return }
      value.spring(1, PROGRESS_FINISH)
      return
    }
    if (raw === 0 && visual === 0) {
      timer = setTimeout(() => startCreep(gen, 0, 0), PROGRESS_CREEP_DELAY)
      return
    }
    const goal = Math.max(raw, visual)
    floor = goal
    value.spring(goal, PROGRESS_SPRING).then(({ finished }) => {
      if (finished && alive && gen === run) {
        timer = setTimeout(() => startCreep(gen, goal, raw), 60)
      }
    })
  }
  let mounted = false
  effect(() => {
    const raw = clamp01(target()), still = reduceMotion()
    untracked(() => {
      if (!mounted) {
        mounted = true
        if (still) { value.set(raw); floor = raw; lastRaw = raw; return }
        drive(raw, true); return
      }
      drive(raw, false)
    })
  })
  return {
    value,
    style: (trackWidth: () => number) => {
      const w = trackWidth()
      return w > 0 ? { transform: [{ translateX: value.sub(1).mul(w) }] } :
        { transformOrigin: 'left center', transform: [{ scaleX: value }] }
    },
  }
}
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
export function popoverMotion(leaving: () => boolean = () => false, up: () => boolean = () => true, instant = false) {
  const calm = untracked(reduceMotion) || instant, progress = new AnimatedValue(calm ? 1 : 0)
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
export const morphLayout = (duration: number) => curve(duration, ...LINK_MORPH_EASING)
export const steady = { type: 'spring', ...SPRING } as const
export const glideTo = curve(200, 0.4, 0, 0.2, 1), opens = curve(220, 0.22, 1, 0.36, 1), closes = curve(150, 0.4, 0, 1, 1)
export const quick = { type: 'spring', stiffness: 1218, damping: 70, mass: 1 } as const
