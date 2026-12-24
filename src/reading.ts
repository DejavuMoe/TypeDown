import { cleanup, effect, keymap, reduceMotion, untracked } from 'nsh'
import type { Extent } from './analysis'
import { mac } from './commands'
// A document that is only read is turned with the keys a reader knows: Space and Page Down by a little less than a page,
// the arrows by a few lines, Home and End to the ends. The keys that would write do nothing but say so.
const PAGE = 0.88, LINES = 58, GLIDE = 180
const punctuation = ['-', '=', '[', ']', '\\', ';', "'", ',', '.', '/', '`']
const typing = [...'abcdefghijklmnopqrstuvwxyz0123456789', ...punctuation].flatMap(key => [key, 'shift+' + key])
type Scrolled = { setScrollOffset: (at: { x: number; y: number }) => void }
type Reader = { on: () => boolean; ref: () => Scrolled | undefined; seen: () => Extent | undefined
  before: () => void; told: () => void }
export function readerKeys({ on, ref, seen, before, told }: Reader) {
  let frame = 0, aim = 0
  const stop = () => { cancelAnimationFrame(frame); frame = 0 }
  const most = () => { const { content, height } = seen() ?? { content: 0, height: 0 }; return Math.max(0, content - height) }
  function to(y: number, glides: boolean) { const at = seen(); if (!at) return
    const from = at.top, start = Date.now(); aim = Math.round(Math.max(0, Math.min(most(), y))); stop(); before()
    const step = () => { const t = glides && !untracked(reduceMotion) ? Math.min(1, (Date.now() - start) / GLIDE) : 1
      ref()?.setScrollOffset({ x: 0, y: from + (aim - from) * (1 - (1 - t) ** 3) })
      frame = t < 1 ? requestAnimationFrame(step) : 0 }
    step()
  } // A key pressed again on the way goes on from where the last one was going.
  const by = (y: number, glides = true) => () => to((frame ? aim : seen()?.top ?? 0) + y, glides)
  const page = (way: number) => () => by(way * (seen()?.height ?? 0) * PAGE)()
  // What lies further down may only be laid out once it is near, and the page is longer then than it was thought to be.
  const end = () => { let tries = 4; const again = () => { to(most(), false); if (--tries) frame = requestAnimationFrame(again) }
    again() }
  const options = { scope: 'app', when: 'always', overFocused: true } as const
  const [first, last] = mac ? ['mod+up', 'mod+down'] : ['mod+home', 'mod+end'], top = () => to(0, false)
  cleanup(stop)
  effect(() => { if (!on()) return stop()
    const off = [keymap.bind({ space: page(1), pagedown: page(1), 'shift+space': page(-1), pageup: page(-1),
      down: by(LINES, false), up: by(-LINES, false) }, { ...options, repeat: true }),
    keymap.bind({ home: top, end, [first]: top, [last]: end }, options),
    keymap.bind(Object.fromEntries([...typing, 'enter', 'backspace', 'delete'].map(key => [key, told])), options)]
    cleanup(() => { for (const one of off) one() }) })
}
