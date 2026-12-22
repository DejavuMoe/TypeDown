import { cleanup, effect } from 'nsh'
import type { RichDecoration, RichEditorSession as Editor } from 'nsh/base'
// Editors given back (a closed or resting document, a snapshot's copy). Nothing reaches across to the native side
// for one of them again: not a decoration, not a measure, not a change from a timer or a card that outlived it.
const released = new WeakSet<Editor>()
export const alive = (editor?: Editor | null): editor is Editor => !!editor && !released.has(editor)
// Marks an editor as given back, before it is disposed, so whatever still holds it stops at once.
export function retire(editor: Editor) { released.add(editor) }
// The size of a document's content, the largest position it has, or -1 for an editor that is gone.
export function contentSize(editor: Editor) {
  if (!alive(editor)) return -1
  try { return (editor.resolve(0) as { end: number }).end } catch { return -1 }
}
// Decorations go to an editor only while it is alive, and only those that lie within its document, so a late list
// made for an older text (a theme switched while the index was rebuilt, a glow that outlived its document) never
// crosses into the native editor. Whether they were set.
export function decorate(editor: Editor, key: string, list: RichDecoration[]) {
  const size = contentSize(editor); if (size < 0) return false
  const fits = list.filter(d => Number.isInteger(d.from) && d.from >= 0 && d.from <= size &&
    (d.to == null || Number.isInteger(d.to) && d.from <= d.to && d.to <= size))
  try { editor.setDecorations(key, fits); return true } catch { return false }
}
// The fields open in the page that shows: the source of a node, a picture's Markdown, the language of a code block.
// The keys are theirs while they are open, so the page does not take the focus as it is laid out again. A key typed
// after the window changed size would otherwise go into the document, in place of the node when that is selected.
let fields = 0
export const typedIn = () => fields > 0
export function holdKeys(open: () => boolean) {
  effect(() => { if (open()) { fields++; cleanup(() => { fields-- }) } })
}
