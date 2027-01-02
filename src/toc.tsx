import { Text, View, computed, type JSX } from 'nsh'
import type { RichNodeJSON as Node, RichNodeViewProps } from 'nsh/base'
import { bodyFont, prefs, t } from './commands'
import { keyOf, pageHooks } from './diagram'
// A line of `[TOC]` as the page shows it: the document's headings, one a row, indented by how deep they lie. A press
// glides to the heading. The line itself is kept as it was written, and the list is never put into the file.
type Title = { level: number; title: string }
// How many headings the list on the page draws. The outline has them all.
export const TOC_ROWS = 300
// How far in each heading stands: under the headings above it that are of a higher level, however many levels were
// left out between them.
export function depths(list: Title[]) { const open: number[] = []
  return list.map(h => { while (open.length && open.at(-1)! >= h.level) open.pop(); return open.push(h.level) - 1 }) }
// The headings of a document read for an export, in their order, wherever they stand.
export function titlesOf(nodes: Node[]): Title[] {
  return nodes.flatMap(n => { if (n.type !== 'heading') return titlesOf(n.content ?? [])
    const title = (n.content ?? []).map(c => c.text ?? ' ').join('').trim().replace(/\s+/g, ' ')
    return title ? [{ level: Number(n.attrs?.level ?? 1), title }] : [] }) }
// The heading an address within the page (`#a-title`) names, by its place in the list: as its title is written in one.
const slug = (s: string) => s.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '')
export function headingOf(list: { title: string }[], anchor: string) { let name = anchor
  try { name = decodeURIComponent(anchor) } catch { /* It is taken as it stands. */ }
  // C# and C++ share a slug. Prefer the title as written, even if it comes later.
  const exact = list.findIndex(h => h.title === name)
  if (exact >= 0) return exact
  const want = slug(name)
  return want ? list.findIndex(h => slug(h.title) === want) : -1 }
export const hasToc = (nodes: Node[]): boolean => nodes.some(n => n.type === 'toc' || !!n.content && hasToc(n.content))
// For paper and pictures, where nothing is pressed, the list is one of the document's own.
export function plainToc(nodes: Node[]): Node[] { if (!hasToc(nodes)) return nodes
  const list = titlesOf(nodes), deep = depths(list)
  const under = (from: number, to: number): Node => { const content: Node[] = []
    for (let i = from; i < to;) { let next = i + 1; while (next < to && deep[next] > deep[i]) next++
      content.push({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: list[i].title,
        marks: [{ type: 'goto', attrs: { to: 'h-' + i } }] }] },
        ...next > i + 1 ? [under(i + 1, next)] : []] }); i = next }
    return { type: 'bulletList', content } }
  const swap = (n: Node): Node[] => n.type === 'toc' ? list.length ? [under(0, list.length)] : [] :
    [n.content ? { ...n, content: n.content.flatMap(swap) } : n]
  return nodes.flatMap(swap)
}
export function TocCard(props: RichNodeViewProps): JSX.Element {
  const list = computed(() => pageHooks.headings(keyOf(props))), deep = computed(() => depths(list()))
  const size = () => Math.round(prefs().fontSize * 0.92), lead = () => Math.round(size() * 1.75)
  return <View testID="toc" role="navigation" accessibilityLabel={t('目录', 'Table of contents')}
    class={`rounded-lg px-1.5 py-1 ${props.selected ? 'bg-primary/10' : ''}`} style={{ marginTop: 2, marginBottom: 2 }}>
    <If when={list().length} else={<Text class="text-muted-foreground" style={{ fontFamily: bodyFont(),
      fontSize: size(), lineHeight: lead() }}>{String(props.node.attrs.source ?? '[TOC]').trim()}</Text>}>
      <Each of={list().slice(0, TOC_ROWS)}>{(h, i) => <View testID={`toc-${i()}`} role="link"
        accessibilityLabel={h().title} onPress={() => pageHooks.toHeading(keyOf(props), i())}
        class="group cursor-pointer self-start rounded" style={{ marginLeft: (deep()[i()] ?? 0) * Math.round(size() * 1.4) }}>
        <Text class={`line-clamp-1 group-hover:text-primary ${deep()[i()] ? 'text-muted-foreground' :
          'text-foreground'}`} style={{ fontFamily: bodyFont(), fontSize: size(), lineHeight: lead() }}>
          {h().title}</Text>
      </View>}</Each>
      <If when={list().length > TOC_ROWS}><Text class="text-muted-foreground" style={{ fontFamily: bodyFont(),
        fontSize: size(), lineHeight: lead() }}>{t(`另有 ${list().length - TOC_ROWS} 个标题，见大纲`,
          `${list().length - TOC_ROWS} more in the outline`)}</Text></If>
    </If>
  </View>
}
