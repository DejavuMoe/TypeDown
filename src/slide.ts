import { AnimatedValue, batch, computed, reduceMotion, signal, untracked } from 'nsh'
import { SPRING } from './motion'
// Folders of the tree that open and shut. The tree always shows what is, and draws only the rows in view, so nothing
// in it waits for a motion: the rows after the folder are in their new places at once and are only drawn on their way
// there. The rows of a folder that opens come up as those after it uncover them. Those of one that shuts are gone from
// the tree, and what is seen of them until they are covered is a drawing of theirs, `gone`. So are those that a folder
// with more rows than fit pushes out of sight. Each folder has a value of its own, 1 when it is open: pressed again on
// its way it turns round where it is, and several move side by side.
export type Slide<Row> = { dir: string; opens: boolean; value: AnimatedValue; gone: Row[]
  // How many rows come or go, how many of them are drawn, and how far the tree has to scroll back for want of rows.
  rows: number; drawn: number; back: number }
type Step = ReturnType<AnimatedValue['interpolate']>
export function createSlides<Row>(where: () => Map<string, number>, isOpen: (dir: string) => boolean,
  within: (id: string, dir: string) => boolean, pitch: number,
  topOf: (dir: string, map: Map<string, number>) => number | undefined = (dir, map) => map.get(dir)) {
  const slides = signal<Slide<Row>[]>([])
  // A folder that something else opened, shut or took away meanwhile no longer slides.
  const live = computed(() => slides().filter(one => topOf(one.dir, where()) !== undefined && isOpen(one.dir) === one.opens))
  // `change` opens or shuts the folder. `room` is how many rows the tree can show: past that nothing slides out or in.
  function run(change: () => void, to: Omit<Slide<Row>, 'value' | 'drawn'>, room: number) {
    const old = untracked(slides).find(one => one.dir === to.dir), rest = untracked(slides).filter(one => one !== old)
    if (!to.rows || untracked(reduceMotion)) return batch(() => { change(); slides.set(rest) })
    const next = { ...to, value: old?.value ?? new AnimatedValue(to.opens ? 0 : 1),
      drawn: Math.min(to.rows, Math.max(1, room)) }
    batch(() => { change(); slides.set([...rest, next]) })
    next.value.spring(to.opens ? 1 : 0, SPRING).then(() => slides.update(all => all.filter(one => one !== next)))
  }
  const ink = (one: Slide<Row>, i: number) => i >= one.drawn ? 1 :
    one.value.interpolate({ inputRange: [(i + .65) / one.drawn, (i + 1) / one.drawn], outputRange: [0, 1] })
  // Where what is drawn of the rows that are gone stands: it stays below the folder, or is pushed down from there.
  function rides(one: Slide<Row>) { const { transform = [] } = style(one.dir)
    const down = one.value.interpolate({ inputRange: [0, 1], outputRange: [0, one.drawn * pitch] })
    return { transform: one.opens ? [...transform, { translateY: down }] : transform } }
  // Inner drawer motion of `Leaving`: on collapse, the leaving subtree slides smoothly up into its `overflow-hidden`
  // clip box right behind the rising siblings (zero overlap, zero gap); on expand, pushed-out siblings fade cleanly.
  function inner(one: Slide<Row>) {
    if (one.opens) return { opacity: one.value.interpolate({ inputRange: [0, 0.85, 1], outputRange: [1, 1, 0] }) }
    return {
      opacity: one.value.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, 0.85, 1] }),
      transform: [{ translateY: one.value.interpolate({ inputRange: [0, 1], outputRange: [-one.drawn * pitch, 0] }) }],
    }
  }
  // How a row is drawn now, or anything that belongs to one.
  function style(id: string): { opacity?: Step | number; transform?: { translateY: Step }[] } {
    const list = live(), map = list.length ? where() : undefined, at = map?.get(id); if (at === undefined) return {}
    const steps: { translateY: Step }[] = []; let opacity: Step | number = 1
    for (const one of list) { const top = topOf(one.dir, map!)!
      if (one.opens && at > top && within(id, one.dir)) { opacity = ink(one, at - top - 1); continue }
      const by = at <= top ? 0 : !one.opens ? one.drawn * pitch : one.rows > one.drawn ? 0 : -one.rows * pitch
      if (by - one.back) steps.push({ translateY: one.value.interpolate({ inputRange: [0, 1],
        outputRange: one.opens ? [by, 0] : [0, by - one.back] }) }) }
    return { ...opacity === 1 ? {} : { opacity }, ...steps.length ? { transform: steps } : {} } }
  return { live, run, style, rides, inner, ink, clear: () => { if (untracked(slides).length) slides.set([]) } }
}
