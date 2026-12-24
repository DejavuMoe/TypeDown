import type { EditorPosition, EditorRef, RichEditorRef, RichEditorSession } from 'nsh/base'
import type { Extent } from './analysis'; import { alive } from './live'
// A text that wraps anew, as the window, a column or a setting changes its width, keeps the line being read where it
// is: the line of the caret while the caret is in sight, or one in the upper part of the page. It is found while the
// text is still laid out as it was, and put back once the new layout is there. Until the reader scrolls or writes it
// stays the same line, so a column that comes and goes leaves the page as it was.
// `hold` is told that the width changes, or with `ends` the room above the text, `settle` that something was laid out,
// and `free` that the reader scrolls.
export type Place = { hold: (ends?: boolean) => void; settle: () => void; free: () => void
  rest?: () => void }
const SETTLED = 300
export function pagePlace(editor: RichEditorSession, view: { ref?: RichEditorRef; extent?: Extent }): Place {
  let kept: { pos: number; gap: number; top: number; revision: number } | undefined, until = 0
  const lineOf = (pos: number) => (editor.coordsAtPos(pos) as { y: number } | null)?.y
  return { free: () => { until = 0 }, hold(ends) { until = Date.now() + SETTLED
    const seen = view.extent; if (!alive(editor) || !seen || !ends && seen.top < 1) { kept = undefined; return }
    const { revision, selection: { head } } = editor
    if (kept && kept.revision === revision && Math.abs(kept.top - seen.top) < 1.5) return
    const caret = head == null ? undefined : lineOf(head)
    const pos = caret != null && caret >= seen.top && caret < seen.top + seen.height - 24 ? head :
      editor.posAtCoords({ x: 0, y: seen.top + Math.min(120, seen.height * 0.3) })
    const y = pos == null ? undefined : lineOf(pos)
    kept = y == null ? undefined : { pos: pos!, gap: y - seen.top, top: seen.top, revision }
  }, settle() { if (!kept || Date.now() > until || !alive(editor) || !view.ref) return
    // A line so far off that it is not laid out is brought near first, and to its place with the layout after that.
    const y = lineOf(kept.pos), now = view.extent?.top ?? 0
    if (y == null) return view.ref.scrollToPosition(kept.pos, { block: 'start', animated: false })
    const top = Math.max(0, y - kept.gap); kept.top = now
    if (Math.abs(top - now) >= 1) view.ref.setScrollOffset({ x: 0, y: top }) } }
}
// The source tells its places only when asked, a moment later, so the line is looked up whenever the view comes to
// rest and is known by the time the width changes.
export function sourcePlace(view: { ref?: EditorRef; selections?: { head: EditorPosition }[] }): Place {
  let kept: { pos: EditorPosition; y: number } | undefined, until = 0, asking = false, again = false, frame = 0
  const topOf = async (pos: EditorPosition) =>
    (await view.ref?.rangeBounds({ start: pos, end: pos }))?.[0]?.bounds.origin.y
  async function settle() { if (!kept || Date.now() > until) return
    if (asking) { again = true; return } asking = true
    const at = kept
    try { do { again = false; const top = await topOf(at.pos), ref = view.ref
      if (top == null || !ref || Math.abs(top - at.y) < 1) break
      const { y } = await ref.scrollOffset(); if (kept !== at || Date.now() > until) break
      ref.setScrollOffset({ x: 0, y: Math.max(0, y + top - at.y) }) } while (again)
    } catch { /* The view is gone. */ } finally { asking = false }
  }
  return { free: () => { until = 0 }, settle: () => { settle() }, hold() { until = Date.now() + SETTLED
    cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { settle(); requestAnimationFrame(() => settle()) })
  }, rest() { if (Date.now() < until || !view.ref) return
    view.ref.visibleRange().then(async ({ start, end }) => { const caret = view.selections?.at(-1)?.head
      const { y } = await view.ref!.scrollOffset(); if (y < 1) { kept = undefined; return }
      const pos = caret && caret.line > start.line && caret.line < end.line ? caret : start, at = await topOf(pos)
      if (at != null && Date.now() > until) kept = { pos, y: at } }).catch(() => {}) } }
}
