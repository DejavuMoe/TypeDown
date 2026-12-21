import { Clipboard, Image, Text, View, cleanup, signal, windowSize } from 'nsh'
import { Dialog, Tooltip, type RichNodeViewProps } from 'nsh/base'
import { pictureRoom, prefs, t } from './commands'; import { icons } from './icons'
// A picture of the page. Its box takes the picture's own proportions once the picture has loaded, up to the width
// of the text, and keeps a quiet placeholder of the same width meanwhile. A press shows it whole. A remote picture
// is loaded only while Preferences allow it; a blocked or failed one is a small badge that names its address.
export type Shot = { src: string; label: string; width: number; height: number }
export const lightbox = signal<Shot>()
export const PICTURE_WIDTH = 640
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
const nameOf = (src: string) => { const last = src.split(/[?#]/)[0].split(/[\\/]/).filter(Boolean).at(-1) ?? src
  try { return decodeURIComponent(last) } catch { return last } }
export function PictureView(props: RichNodeViewProps, place: (src: string) => string) {
  const failed = signal(''), learned = signal(0), copied = signal(false); let rendered: Natural | undefined
  let timer: ReturnType<typeof setTimeout> | undefined; cleanup(() => clearTimeout(timer))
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
      return <View testID="picture-badge" tooltip={<Tooltip class="max-w-[420px] rounded-lg border border-border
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
      </View>
    }
    learned(); const known = rendered = knownSize(at), room = pictureRoom()
    const w = Number(width) || known?.width || 0, h = Number(height) || known?.height || 0
    const box = w && h ? { width: Math.min(w, room), aspectRatio: w / h } : { width: room, aspectRatio: 16 / 9 }
    return <View testID={known ? 'picture' : 'picture-pending'} role="button" accessibilityLabel={label || nameOf(raw)}
      accessibilityHint={t('查看大图', 'View full size')} style={{ ...box, maxWidth: '100%' }}
      onPress={() => { if (known) lightbox.set({ src: at, label: label || nameOf(raw), width: known.width,
        height: known.height }) }}
      class={`self-start overflow-hidden rounded-md ${known ? 'cursor-zoom-in' : 'bg-muted/70'}`}>
      <Image src={at} accessibilityLabel={label} style={{ width: '100%', height: '100%', objectFit: 'contain' }}
        onLoad={e => { rememberSize(at, e.size); const r = rendered
          if (!r || r.width !== e.size.width || r.height !== e.size.height) learned.update(n => n + 1) }}
        onError={() => failed.set(at)} />
    </View>
  }
}
// The picture as large as the window lets it be, never larger than it is, with its name under it. A press
// beside it or Escape puts it away.
export function Lightbox() { const shot = lightbox()!, { width, height } = shot
  const scale = () => Math.min(1, windowSize().width * 0.9 / width, (windowSize().height * 0.9 - 40) / height)
  return <Dialog testID="lightbox" animation="fade" backdropClass="bg-black/75" accessibilityLabel={shot.label}
    onOpenChange={e => { if (!e.open) lightbox.set(undefined) }} class="m-auto items-center gap-2.5">
    <Image testID="lightbox-image" src={shot.src} accessibilityLabel={shot.label} style={{
      width: Math.max(1, Math.round(shot.width * scale())), height: Math.max(1, Math.round(shot.height * scale())),
      objectFit: 'contain' }} />
    <Text testID="lightbox-caption" class="max-w-[640px] text-center text-xs text-white/80 line-clamp-1">
      {shot.label}</Text>
  </Dialog>
}
