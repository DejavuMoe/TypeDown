import { Canvas, OffscreenCanvas, Scroll, Text, computed, token,
  type CanvasRenderingContext2D as Context } from 'nsh'
import { t } from './commands'

type Point = [number, number]
// One step of a flowchart chain: a node, its optional label, then an arrow with an optional label, or the end.
const label = String.raw`(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?`
const step = new RegExp(String.raw`^([\w.\p{L}]+)${label}\s*(?:(-->|-\.->|==>)\s*(?:\|([^|]*)\|\s*)?|$)`, 'u')
function stroke(ctx: Context, points: Point[], dash: number[] = []) {
  ctx.beginPath()
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))
  ctx.setLineDash(dash)
  ctx.stroke()
}
// The editor, the reading view and the export draw one bounded scene of a Mermaid flowchart.
// A source that does not parse whole is rejected, and stays text.
export function layoutDiagram(source: string) {
  const [header = '', ...rows] = source.split(/[\r\n;]+/).map(s => s.trim()).filter(s => s && !s.startsWith('%%'))
  const direction = /^(?:graph|flowchart)\s+(LR|RL|TB|TD|BT)$/i.exec(header)?.[1].toUpperCase()
  if (source.length > 16384 || !direction || !rows.length || rows.length > 160) return
  const names: string[] = [], ids = new Map<string, number>()
  const edges: { from: number; to: number; label: string; dashed: boolean }[] = []
  function node(id: string, label?: string) {
    const index = ids.get(id) ?? names.push(id) - 1
    ids.set(id, index)
    if (label) names[index] = label.replace(/^"|"$/g, '')
    return index
  }
  for (const row of rows) {
    let from = -1, arrow: (string | undefined)[] = []
    for (let rest = row, m = step.exec(rest); rest; rest = rest.slice(m![0].length), m = step.exec(rest)) {
      if (!m) return
      const to = node(m[1], m[2] ?? m[3] ?? m[4])
      if (from >= 0) edges.push({ from, to, label: arrow[1] ?? '', dashed: arrow[0] === '-.->' })
      from = to
      arrow = [m[5], m[6]]
    }
    if (arrow[0]) return
  }
  const labels = [...names, ...edges.map(e => e.label)]
  if (names.length > 48 || edges.length > 80 || labels.some(s => s.length > 160)) return
  // An edge back to an earlier node closes a loop. It is painted, and left out of the ranking.
  const rank = names.map(() => 0)
  for (let pass = 0; pass < names.length; pass++)
    for (const e of edges) if (e.from < e.to) rank[e.to] = Math.max(rank[e.to], rank[e.from] + 1)
  const across = /LR|RL/.test(direction), reverse = /RL|BT/.test(direction), depth = Math.max(...rank) + 1
  const lanes = rank.map(n => rank.filter(v => v === n).length), breadth = Math.max(...lanes)
  const width = 160 * (across ? depth : breadth), height = 90 * (across ? breadth : depth)
  if (width > 4096 || height > 4096 || width * height > 2500000) return
  const positions = rank.map((n, i): Point => {
    const lane = rank.slice(0, i).filter(v => v === n).length + (breadth - lanes[i]) / 2
    const layer = reverse ? depth - 1 - n : n
    return [80 + 160 * (across ? layer : lane), 45 + 90 * (across ? lane : layer)]
  })
  function draw(ctx: Context, ink: string, paper: string, accent: string) {
    Object.assign(ctx, { font: '13px sans-serif', textAlign: 'center', lineWidth: 1.5, fillStyle: paper })
    ctx.strokeStyle = accent
    ctx.fillRect(0, 0, width, height)
    for (const { from, to, label, dashed } of edges) {
      const [x, y] = positions[from], [p, q] = positions[to], loop = from === to, a = Math.atan2(q - y, p - x)
      // An edge stops at the border of its target box. An edge to its own node returns below the box.
      const factor = loop ? Infinity : Math.max(Math.abs(p - x) / 55, Math.abs(q - y) / 17)
      const u = p - (p - x) / factor, v = q + (loop ? 22 : 0) - (q - y) / factor
      stroke(ctx, loop ? [[x, y], [x + 67, y], [x + 67, y + 22], [u, v]] : [[x, y], [u, v]], dashed ? [4, 4] : [])
      const barb = (d: number): Point => [u - 9 * Math.cos(a + d), v - 9 * Math.sin(a + d)]
      stroke(ctx, [barb(-0.45), [u, v], barb(0.45)])
      ctx.fillStyle = ink
      ctx.fillText(label, (x + p) / 2, (y + q) / 2 - 5, 120)
    }
    positions.forEach(([x, y], i) => {
      ctx.fillStyle = paper
      ctx.fillRect(x - 55, y - 17, 110, 34)
      ctx.strokeRect(x - 55, y - 17, 110, 34)
      ctx.fillStyle = ink
      ctx.fillText(names[i], x, y + 5, 102)
    })
  }
  return { width, height, draw, names, edges }
}
// A PNG for the HTML export, at twice the size and at most 4 MiB.
export async function diagramImage(source: string) {
  const scene = layoutDiagram(source)
  if (!scene || scene.width > 960 || scene.height > 1440 || scene.width * scene.height > 1e6) return
  try {
    const canvas = new OffscreenCanvas(scene.width, scene.height)
    scene.draw(canvas.getContext('2d'), '#162133', '#fff', '#225483')
    const blob = await canvas.convertToBlob({ type: 'image/png', scale: 2 })
    return blob.type === 'image/png' && blob.size <= 4 << 20 ? new Uint8Array(await blob.arrayBuffer()) : undefined
  } catch { return }
}
export function Diagram(p: { source: string; maxHeight?: number }) {
  const scene = computed(() => layoutDiagram(p.source))
  const paint = (ctx: Context) => scene()?.draw(ctx, token('foreground'), token('background'), token('primary'))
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
