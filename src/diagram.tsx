import { Canvas, OffscreenCanvas, Scroll, Text, colorScheme, computed, token,
  type CanvasRenderingContext2D as Context } from 'nsh'
import { t } from './commands'

type Point = [number, number]
// What a drawing is painted with: its text, its page, its lines, and the hues a pie gives its slices in order.
type Palette = { ink: string; paper: string; line: string; hues: string[] }
// Eight categorical hues, stepped for a light and for a dark page. Neighbours stay apart for colour-blind readers.
const light = '#257de0 #f47230 #00b894 #f2a600 #ee7fac #008a17 #6a4ce2 #ec4647'.split(' ')
const dark = '#338ced #e76624 #00a888 #d28e05 #e24d8b #0aac23 #9887ef #eb6263'.split(' ')
// One step of a flowchart chain: a node, its optional label, then an arrow with an optional label, or the end.
const id = String.raw`[\w.\p{L}]+`, label = String.raw`(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?`
const step = new RegExp(String.raw`^(${id})${label}\s*(?:(-->|-\.->|==>)\s*(?:\|([^|]*)\|\s*)?|$)`, 'u')
// A sequence diagram names its participants and sends messages between them: `A->>B: text`, dashed with `--`.
const actor = new RegExp(String.raw`^(?:participant|actor)\s+(${id})(?:\s+as\s+(.+))?$`, 'u')
const message = new RegExp(String.raw`^(${id})\s*(--?)(?:>>|>|\)|x)[+-]?\s*(${id})\s*:\s*(.*)$`, 'u')
const slice = /^"([^"]{1,160})"\s*:\s*(\d+(?:\.\d+)?)$/
const kinds = /^(?:(sequenceDiagram)|(pie)(?:\s+showData)?(?:\s+title\s+(.+))?|(?:graph|flowchart)\s+(LR|RL|TB|TD|BT))$/i
function stroke(ctx: Context, points: Point[], dash: number[] = []) {
  ctx.beginPath()
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))
  ctx.setLineDash(dash)
  ctx.stroke()
}
// A filled head where a line arrives at angle `a`. The ink is left for the label that follows.
function head(ctx: Context, p: Palette, x: number, y: number, a: number) {
  ctx.beginPath()
  ctx.moveTo(x, y)
  for (const d of [-0.42, 0.42]) ctx.lineTo(x - 10 * Math.cos(a + d), y - 10 * Math.sin(a + d))
  ctx.fillStyle = p.line
  ctx.fill()
  ctx.fillStyle = p.ink
}
// A card with round corners around its middle: the page tinted with the line colour, under a crisp outline.
function card(ctx: Context, p: Palette, x: number, y: number, text: string) {
  const l = x - 55, r = x + 55, top = y - 17, bottom = y + 17
  ctx.beginPath()
  ctx.moveTo(l + 8, top)
  for (const [a, b, c, d] of [[r, top, r, bottom], [r, bottom, l, bottom], [l, bottom, l, top], [l, top, r, top]])
    ctx.arcTo(a, b, c, d, 8)
  for (const fill of [p.paper, p.line.slice(0, 7) + '1f']) {
    ctx.fillStyle = fill
    ctx.fill()
  }
  ctx.setLineDash([])
  ctx.stroke()
  ctx.fillStyle = p.ink
  ctx.fillText(text, x, y + 5, 98)
}
function start(ctx: Context, p: Palette, width: number, height: number, title = '') {
  Object.assign(ctx, { font: '600 14px sans-serif', textAlign: 'center', lineWidth: 1.5, fillStyle: p.paper })
  ctx.fillRect(0, 0, width, height)
  Object.assign(ctx, { fillStyle: p.ink, strokeStyle: p.line })
  ctx.fillText(title, width / 2, 24, width - 32)
  ctx.font = '13px sans-serif'
}
// The editor, the reading view and the export draw one bounded scene of a Mermaid flowchart, sequence diagram or
// pie chart. A source that does not parse whole is rejected, and stays text.
export function layoutDiagram(source: string) {
  const [header = '', ...rows] = source.split(/[\r\n;]+/).map(s => s.trim()).filter(s => s && !s.startsWith('%%'))
  const kind = kinds.exec(header), names: string[] = [], ids = new Map<string, number>()
  const edges: { from: number; to: number; label: string; dashed: boolean }[] = []
  if (source.length > 16384 || !kind || !rows.length || rows.length > 160) return
  function node(id: string, label?: string) {
    const index = ids.get(id) ?? names.push(id) - 1
    ids.set(id, index)
    // Quotes around a label, and the second bracket of a shape such as `[(text)]`, are not part of its text.
    if (label) names[index] = label.replace(/^(?:"([^"]*)"|\(([^()]*)\)|\[([^[\]]*)\])$/, '$1$2$3')
    return index
  }
  const fits = (width: number, height: number) => width <= 4096 && height <= 4096 && width * height <= 2500000
  if (kind[2]) {
    const title = kind[3] ?? (/^title\s/i.test(rows[0]) ? rows.shift()!.slice(6).trim() : ''), top = title ? 36 : 0
    const parts = rows.map(row => slice.exec(row)!), total = parts.reduce((sum, m) => sum + Number(m?.[2]), 0)
    const height = top + Math.max(200, 28 + 26 * parts.length), y = (top + height) / 2
    // More slices than hues would repeat a colour, so such a chart stays text.
    if (!(total > 0) || parts.length > 8 || title.length > 160) return
    return { width: 480, height, names: parts.map(m => m[1]), edges, draw(ctx: Context, p: Palette) {
      start(ctx, p, 480, height, title)
      ctx.textAlign = 'left'
      parts.reduce((from, [, name, value], i) => {
        const to = from + +value / total * Math.PI * 2, row = y - 13 * parts.length + 26 * i
        Object.assign(ctx, { fillStyle: p.hues[i], strokeStyle: p.paper, lineWidth: 2 })
        ctx.beginPath()
        ctx.moveTo(116, y)
        ctx.arc(116, y, 84, from, to)
        ctx.closePath()
        ctx.fill()
        if (parts.length > 1) ctx.stroke()
        ctx.fillRect(236, row + 7, 12, 12)
        ctx.fillStyle = p.ink
        ctx.fillText(`${name}  ${Math.round(+value / total * 1000) / 10}%`, 258, row + 18, 206)
        return to
      }, -Math.PI / 2)
    } }
  }
  for (const row of rows) {
    const a = kind[1] && actor.exec(row), m = kind[1] && message.exec(row)
    let from = -1, arrow: (string | undefined)[] = []
    if (a) node(a[1], a[2])
    else if (m) edges.push({ from: node(m[1]), to: node(m[3]), label: m[4], dashed: m[2] === '--' })
    else if (kind[1]) return
    else for (let rest = row, s = step.exec(rest); rest; rest = rest.slice(s![0].length), s = step.exec(rest)) {
      if (!s) return
      const to = node(s[1], s[2] ?? s[3] ?? s[4])
      if (from >= 0) edges.push({ from, to, label: arrow[1] ?? '', dashed: arrow[0] === '-.->' })
      from = to
      arrow = [s[5], s[6]]
    }
    if (arrow[0]) return
  }
  const labels = [...names, ...edges.map(e => e.label)]
  if (names.length > 48 || edges.length > 80 || labels.some(s => s.length > 160)) return
  if (kind[1]) {
    const width = 160 * names.length, height = 78 + 44 * edges.length, at = (i: number) => 80 + 160 * i
    return edges.length && fits(width, height) ? { width, height, names, edges, draw(ctx: Context, p: Palette) {
      start(ctx, p, width, height)
      names.forEach((name, i) => {
        ctx.strokeStyle = p.ink.slice(0, 7) + '55'
        stroke(ctx, [[at(i), 48], [at(i), height - 12]], [3, 4])
        ctx.strokeStyle = p.line
        card(ctx, p, at(i), 31, name)
      })
      edges.forEach(({ from, to, label, dashed }, i) => {
        const x = at(from), end = at(to), y = 88 + 44 * i, self = from === to
        stroke(ctx, self ? [[x, y - 14], [x + 36, y - 14], [x + 36, y], [x, y]] : [[x, y], [end, y]],
          dashed ? [5, 4] : [])
        head(ctx, p, end, y, end > x ? 0 : Math.PI)
        ctx.fillText(label, self ? x + 18 : (x + end) / 2, y - (self ? 20 : 7), self ? 120 : Math.abs(end - x) - 16)
      })
    } } : undefined
  }
  // An edge back to an earlier node closes a loop. It is painted, and left out of the ranking.
  const rank = names.map(() => 0)
  for (let pass = 0; pass < names.length; pass++)
    for (const e of edges) if (e.from < e.to) rank[e.to] = Math.max(rank[e.to], rank[e.from] + 1)
  // An edge that passes a rank takes a place there, as a node would, and bends at it instead of crossing the cards.
  const via = edges.map(({ from, to }) => {
    const step = Math.sign(rank[to] - rank[from]), bends: number[] = []
    if (rank.length + Math.abs(rank[to] - rank[from]) <= 256)
      for (let r = rank[from] + step; step && r !== rank[to]; r += step) bends.push(rank.push(r) - 1)
    return bends
  })
  const across = /LR|RL/i.test(kind[4]), reverse = /RL|BT/i.test(kind[4]), depth = Math.max(...rank) + 1
  const lanes = rank.map(n => rank.filter(v => v === n).length), breadth = Math.max(...lanes)
  const width = 160 * (across ? depth : breadth), height = 90 * (across ? breadth : depth)
  if (!fits(width, height)) return
  const positions = rank.map((n, i): Point => {
    const lane = rank.slice(0, i).filter(v => v === n).length + (breadth - lanes[i]) / 2
    const layer = reverse ? depth - 1 - n : n
    return [80 + 160 * (across ? layer : lane), 45 + 90 * (across ? lane : layer)]
  })
  function draw(ctx: Context, p: Palette) {
    start(ctx, p, width, height)
    edges.forEach(({ from, to, label, dashed }, i) => {
      const [x, y] = positions[from], [u, v] = positions[to], loop = from === to
      const bends = via[i].map(k => positions[k]), [a, b] = bends.at(-1) ?? [x, y], mid = bends[bends.length >> 1]
      // An edge stops at the border of its target card. One to its own node leaves the side and returns from below.
      const factor = Math.max(Math.abs(u - a) / 55, Math.abs(v - b) / 17)
      const tip: Point = loop ? [x + 20, y + 17] : [u - (u - a) / factor, v - (v - b) / factor]
      stroke(ctx, loop ? [[x, y - 6], [x + 75, y - 6], [x + 75, y + 28], [x + 20, y + 28], tip] :
        [[x, y], ...bends, tip], dashed ? [4, 4] : [])
      head(ctx, p, ...tip, loop ? -Math.PI / 2 : Math.atan2(v - b, u - a))
      // A label sits on a patch of the page: at a bend, above a level edge where the cards leave room, else on the line.
      const cx = loop ? x + 48 : mid?.[0] ?? (x + u) / 2
      const cy = loop ? y + 38 : mid?.[1] ?? (v === y ? y - 28 : (y + v) / 2)
      const patch = label && Math.min(ctx.measureText(label).width, 120) + 8
      ctx.fillStyle = p.paper
      if (patch) ctx.fillRect(cx - patch / 2, cy - 9, patch, 18)
      ctx.fillStyle = p.ink
      ctx.fillText(label, cx, cy + 4.5, 120)
    })
    names.forEach((name, i) => card(ctx, p, ...positions[i], name))
  }
  return { width, height, draw, names, edges }
}
// A PNG for the HTML export, on white paper whatever the theme, at twice the size and at most 4 MiB.
export async function diagramImage(source: string) {
  const scene = layoutDiagram(source)
  if (!scene || scene.width > 960 || scene.height > 1440 || scene.width * scene.height > 1e6) return
  try {
    const canvas = new OffscreenCanvas(scene.width, scene.height)
    scene.draw(canvas.getContext('2d'), { ink: '#162133', paper: '#fff', line: '#225483', hues: light })
    const blob = await canvas.convertToBlob({ type: 'image/png', scale: 2 })
    return blob.type === 'image/png' && blob.size <= 4 << 20 ? new Uint8Array(await blob.arrayBuffer()) : undefined
  } catch { return }
}
// The live drawing reads the theme's tokens, so it is painted again when the appearance changes.
export function Diagram(p: { source: string; maxHeight?: number }) {
  const scene = computed(() => layoutDiagram(p.source))
  const paint = (ctx: Context) => scene()?.draw(ctx, { ink: token('foreground'), paper: token('background'),
    line: token('primary'), hues: colorScheme() === 'dark' ? dark : light })
  const kept = <Text role="status" class="text-sm text-muted-foreground">
    {t('图表保留为源码', 'Diagram kept as source')}</Text>
  return <If when={scene()} else={kept}>
    {s => <Scroll testID="diagram-preview" class="self-stretch"
      style={{ height: Math.min(s().height, p.maxHeight ?? 360) }}>
      <Scroll horizontal style={{ height: s().height }}>
        <Canvas accessible role="image" accessibilityLabel={s().names.join(', ')} testID="diagram-canvas"
          style={{ width: s().width, height: s().height }} draw={paint} />
      </Scroll>
    </Scroll>}
  </If>
}
