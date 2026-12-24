import { batch, signal } from 'nsh'
import type { Target } from './commands'; import { parentPath } from './disk'
import { fits, under, w } from './workspace'
// An entry of the files tree carried to another folder with the pointer. The tree as a whole is what is dragged, so a
// row that scrolls out of the list on the way does not end the drag: `held` says which row it is.
type Timer = ReturnType<typeof setTimeout>
// How long the pointer rests on a closed folder before it opens.
export const REST = 600
export function createCarry() {
  // `held` is the row under the pointer, which a press takes along and keeps until the button is up. `from` is the
  // path on its way, and `into` the folder that would take it.
  const held = signal<Target>(), from = signal(''), into = signal('')
  let here: Target | undefined, down = false, opening: Timer | undefined, ending: Timer | undefined
  // The folders that opened on the way. They close again, except those the entry went into.
  let opened: string[] = []
  const hover = (row?: Target) => { here = row; if (!down) held.set(row) }
  // A finger scrolls the tree, and has the menu to move with.
  const press = (row: Target, finger = false) => { down = true; held.set(finger ? undefined : row) }
  function stop(kept = '') { clearTimeout(opening); clearTimeout(ending)
    const shut = opened.filter(dir => !kept || !under(kept, dir)); opened = []
    batch(() => { from.set(''); into.set('')
      if (shut.length) w.expand(w.expanded().filter(dir => !shut.includes(dir))) })
  } // The button is up. A drop is told right after this, so the drag is put away a moment later.
  function release() { down = false; held.set(here); clearTimeout(ending)
    if (from()) ending = setTimeout(stop, 80)
  } // The pointer is over a row, or beside the rows, where the entry would go into `dir`.
  function over({ path }: Target, dir: string, row?: Target) { clearTimeout(opening)
    const taken = fits(path, dir); batch(() => { from.set(path); into.set(taken ? dir : '') })
    if (taken && row?.directory && !w.expanded().includes(row.path)) opening = setTimeout(() => {
      if (into() !== row.path) return; opened.push(row.path); w.expand([...w.expanded(), row.path])
      w.invoke(() => w.browse(row.path)) }, REST)
  } const out = () => { clearTimeout(opening); into.set('') }
  function drop(target: Target, dir: string) { const taken = fits(target.path, dir); stop(taken ? dir : '')
    if (taken) w.invoke(() => w.move(target, dir)) }
  // What a view needs to take the entry into `dir`.
  const takes = (dir: () => string, row?: Target) => ({ onDragLeave: out,
    onDragEnter: (e: { value: unknown }) => over(e.value as Target, dir(), row),
    onDrop: (e: { value: unknown }) => drop(e.value as Target, dir()) })
  return { held, from, into, hover, press, release, stop, takes }
}
// The folder a row stands for: itself, or the one it lies in.
export const homeOf = (id: string, folder: boolean) => folder ? id : id.includes('\0') ? id.split('\0')[0] :
  parentPath(id)
