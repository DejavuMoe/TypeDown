import { Clipboard, Image, Overlay, Text, View, cleanup, effect, keymap, signal, untracked, type ViewRef } from 'nsh'
import { Input, Tooltip, setTextSelection, type RichNodeViewProps } from 'nsh/base'
import { mono, pictureRoom, prefs, t } from './commands'; import { icons } from './icons'
import { pageHooks } from './diagram'; import { alive, holdKeys } from './live'
// A picture of the page. Its box takes the picture's own proportions once the picture has loaded, up to the width
// of the text, and keeps a quiet placeholder of the same width meanwhile. A remote picture is loaded only while
// Preferences allow it; a blocked or failed one is a small badge that names its address. A press on either shows
// its Markdown on a small card under it, to be typed over: nothing on the page moves, and Return, Escape or a
// press elsewhere puts the card away with what was typed read as the picture it names.
// The width of the text in the pane that shows the page, which a picture never passes in a narrow window.
export const textWidth = signal(668)
export { pictureRoom }
// The natural size of the pictures that have loaded, by the address they loaded from, the one used longest ago let go
// first. A card that is made again (scrolling, a new layout) starts from it, so its box never falls back to a
// placeholder and snaps to the proportions it already knew.
export type Natural = { width: number; height: number }
export const PICTURE_SIZES = 256
export const pictureSizes = new Map<string, Natural>()
export function knownSize(src: string) { const hit = pictureSizes.get(src); if (!hit) return
  pictureSizes.delete(src); pictureSizes.set(src, hit); return hit }
// Whether the size is new: a picture that reports the size it had changes nothing.
export function rememberSize(src: string, size: Natural) { const old = pictureSizes.get(src)
  if (!(size.width > 0 && size.height > 0)) return false
  if (old && old.width === size.width && old.height === size.height) { knownSize(src); return false }
  pictureSizes.delete(src); pictureSizes.set(src, { width: size.width, height: size.height })
  for (const key of pictureSizes.keys()) if (pictureSizes.size > PICTURE_SIZES) pictureSizes.delete(key); else break
  return true }
// The Markdown of a picture: its description, its address (in angle brackets when it holds a space or a
// bracket) and its title.
const written = /^!\[((?:[^\[\]\\]|\\.)*)\]\(\s*(?:<([^<>\n]*)>|([^\s()]*))(?:\s+"((?:[^"\\]|\\.)*)")?\s*\)$/
const nameOf = (src: string) => { const last = src.split(/[?#]/)[0].split(/[\\/]/).filter(Boolean).at(-1) ?? src
  try { return decodeURIComponent(last) } catch { return last } }
export function PictureView(props: RichNodeViewProps, place: (src: string) => string) {
  const failed = signal(''), learned = signal(0), copied = signal(false); let rendered: Natural | undefined
  // The address whose size was asked for, and the one that would not tell it and is drawn to find out.
  const unsized = signal(''); let asked = ''
  let timer: ReturnType<typeof setTimeout> | undefined; cleanup(() => clearTimeout(timer))
  // Its Markdown, shown at a press and read again when the card closes. A source that reads as no picture
  // leaves the picture as it was; an empty one takes it out.
  const open = signal(false), draft = signal(''); let anchor: ViewRef | undefined, was = props.selected
  const spell = () => { const { markdownSrc, src, alt, title } = props.node.attrs
    const raw = String(markdownSrc ?? src ?? '')
    return `![${String(alt ?? '')}](${/[\s()]/.test(raw) ? `<${raw}>` : raw}` +
      (title ? ` "${String(title).replace(/"/g, '\\"')}"` : '') + ')' }
  const begin = () => { if (!open() && !pageHooks.reading()) { draft.set(spell()); open.set(true) } }
  function done(back = false) { if (!open()) return; open.set(false); const text = draft().trim()
    if (!alive(props.editor)) return
    try { const pos = props.getPos()
      if (!text) props.deleteNode()
      else if (text !== spell()) { const m = written.exec(text), raw = m ? m[2] ?? m[3] ?? '' : ''
        if (m) props.updateAttributes({ alt: m[1], title: m[4] ? m[4].replace(/\\"/g, '"') : null,
          markdownSrc: raw, src: place(raw) }) }
      if (back && pos != null) { props.editor.run(setTextSelection(text ? pos + 1 : pos)); props.editor.focus() }
    } catch { /* The picture is gone. */ } }
  effect(() => { const now = props.selected; if (now && !was && !untracked(open)) begin(); was = now })
  effect(() => { if (pageHooks.reading()) untracked(() => done()) }); holdKeys(open)
  function Source() { keymap.bind('escape', () => done(true), { scope: 'app', when: 'always', overFocused: true })
    return <Overlay anchor={anchor ?? null} placement="bottom" align="start" offset={6} margin={8}
      onCancel={() => done(true)} onPressOutside={() => done()}>
      <View testID="picture-card" style={{ backdropFilter: 'blur(14px)' }} class="h-9 w-[440px] max-w-[92%] flex-row
        items-center rounded-lg border border-border/70 bg-popover/90 px-2.5 shadow-md">
        <Input testID="picture-source" autoFocus autoCorrect={false} autoCapitalize="none" value={draft()}
          accessibilityLabel={t('图片的 Markdown', 'The picture’s Markdown')} onChange={e => draft.set(e.value)}
          onSubmit={() => done(true)} class="h-7 flex-1 border-0 bg-transparent p-0 text-[12.5px] text-foreground"
          style={{ fontFamily: mono }} />
      </View>
    </Overlay> }
  const source = () => <If when={open()}><Source /></If>
  async function copy(url: string) {
    if (await Clipboard.writeText(url) === 'failed') return
    copied.set(true); clearTimeout(timer); timer = setTimeout(() => copied.set(false), 1500)
  } return () => {
    const { src, markdownSrc, alt, width, height } = props.node.attrs, raw = String(markdownSrc ?? src ?? '')
    const at = place(raw), remote = /^https?:\/\//i.test(at), label = String(alt ?? '')
    if (!at) return <Text class="text-muted-foreground">{'▧ ' + (label || 'Image')}</Text>
    if (remote && !prefs().remoteImages || at === failed()) {
      const off = remote && !prefs().remoteImages, why = off ? t('远程图片已在设置中关闭', 'Remote pictures are off') :
        t('图片无法加载', 'The picture did not load')
      return <View testID="picture-badge" ref={node => { anchor = node }} onPress={begin}
        tooltip={<Tooltip class="max-w-[420px] rounded-lg border border-border
        bg-popover px-2 py-1 shadow-md"><Text class="text-xs text-popover-foreground">{raw}</Text></Tooltip>}
        accessibilityLabel={`${label || nameOf(raw)}: ${why}`} class="max-w-full flex-row items-center gap-2
        self-start rounded-lg border border-border bg-card py-1 pl-2.5 pr-1">
        <Image src={icons.imageOff} class="size-4 tint-muted-foreground" />
        <Text class="shrink text-xs text-muted-foreground line-clamp-1">{(label || nameOf(raw)) + ' · ' + why}</Text>
        <If when={remote}>
          <View testID="picture-copy" role="button" accessibilityLabel={t('复制图片地址', 'Copy picture address')}
            onPress={() => { copy(raw).catch(() => {}) }} class="h-6 cursor-pointer flex-row items-center gap-1
            rounded-md px-1.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary/45">
            <Image src={copied() ? icons.check : icons.copy} class="size-3 tint-muted-foreground" />
            <Text class="text-[11px] text-muted-foreground">{copied() ? t('已复制', 'Copied') : t('复制地址', 'Copy URL')}
            </Text>
          </View>
        </If>
        {source()}
      </View>
    }
    learned(); const known = rendered = knownSize(at), room = pictureRoom()
    const w = Number(width) || known?.width || 0, h = Number(height) || known?.height || 0
    const box = w && h ? { width: Math.min(w, room), aspectRatio: w / h } : { width: room, aspectRatio: 16 / 9 }
    // A picture is drawn once its proportions are known, so the host decodes it one time, for the box it stays
    // in: drawn into a placeholder first, it would be decoded for that box and again for its own.
    if (!(w && h) && asked !== at) { asked = at
      Image.getSize(at).then(size => { if (rememberSize(at, size)) learned.update(n => n + 1)
        else if (!knownSize(at)) unsized.set(at) }, () => unsized.set(at)) }
    return <View testID={known ? 'picture' : 'picture-pending'} accessibilityLabel={label || nameOf(raw)}
      ref={node => { anchor = node }} onPress={begin} style={{ ...box, maxWidth: '100%' }}
      class={`self-start ${pageHooks.reading() ? '' : 'cursor-pointer'} overflow-hidden rounded-md ${known ? '' : 'bg-muted/70'}`}>
      <If when={!!(w && h) || unsized() === at}>
        <Image src={at} accessibilityLabel={label} style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          onLoad={e => { rememberSize(at, e.size); const r = rendered
            if (!r || r.width !== e.size.width || r.height !== e.size.height) learned.update(n => n + 1) }}
          onError={() => failed.set(at)} />
      </If>
      {source()}
    </View>
  }
}
