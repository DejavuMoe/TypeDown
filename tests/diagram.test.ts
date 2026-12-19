import { expect, test } from 'nsh/test'
import { layoutDiagram, diagramImage } from '../src/diagram'

// A page, an ink, a line colour and eight hues that no theme has, to tell what a scene paints with.
const palette = { ink: '#010101', paper: '#020202', line: '#030303', hues: [1, 2, 3, 4, 5, 6, 7, 8].map(n => '#a' + n) }
// Paints a scene on a context that records every call and every property it is given, in order.
function paint(source: string, p = palette) {
  const calls: unknown[][] = []
  const ctx = new Proxy({ measureText: (s: string) => ({ width: s.length * 7 }) } as Record<string, unknown>, {
    get: (own, key: string) => own[key] ?? ((...args: unknown[]) => { calls.push([key, ...args]) }),
    set: (_, key: string, value) => !!calls.push([key, value]),
  })
  layoutDiagram(source)!.draw(ctx as never, p)
  const of = (name: string) => calls.filter(c => c[0] === name).map(c => c.slice(1))
  return { of, colors: [...new Set([...of('fillStyle'), ...of('strokeStyle')].map(c => String(c[0])))].sort() }
}

test('flowcharts share layered geometry, labelled arrows, cycles and every direction', () => {
  const source = 'A[采样] --> B{数据有效？}\nB -->|是| C[(记录)]\nB -->|否| D["重新测量"]\nD -.-> A; C ==> C'
  const lr = layoutDiagram('flowchart LR\n%% comment\n' + source)!
  expect(lr.names).toEqual(['采样', '数据有效？', '记录', '重新测量'])
  // A shape this drawing does not know stays text. Brackets that belong to the words stay in the label.
  expect(layoutDiagram('graph LR\nA --> C[[子]]')).toBeUndefined()
  expect(layoutDiagram('graph LR\nA["引号"] --> B[f(x)] --> C[(a) + (b)]')!.names).toEqual(['引号', 'f(x)', '(a) + (b)'])
  expect(lr.edges[1].label).toBe('是')
  expect(lr.edges[3]).toEqual({ from: 3, to: 0, label: '', dashed: true })
  expect(lr.edges[4]).toMatchObject({ from: 2, to: 2 })
  expect(lr.width).toBeGreaterThan(lr.height)
  for (const direction of ['TB', 'TD', 'BT']) expect(layoutDiagram(`graph ${direction}\n` + source)!.width).toBeLessThan(lr.width)
  expect(layoutDiagram('graph RL\n' + source)).toMatchObject({ width: lr.width, height: lr.height })
})

test('a flowchart is painted with the palette it is given: round cards, crisp lines and filled arrow heads', () => {
  const { of, colors } = paint('graph LR\nA[开始] -->|下一步| B(结束)\nB -.-> B')
  // Nothing is painted in a colour of its own, so a drawing follows the theme and the export gets its paper.
  expect(colors).toEqual(['#010101', '#020202', '#030303', '#0303031f'])
  expect(of('fillRect')[0]).toEqual([0, 0, 320, 90])
  expect(of('arcTo')).toHaveLength(8)
  expect(of('arcTo').every(corner => corner[4] === 8)).toBe(true)
  expect(of('lineWidth')).toEqual([[1.5]])
  expect(of('setLineDash')).toEqual([[[]], [[4, 4]], [[]], [[]]])
  // Two heads, then a page fill and a tint under each of the two cards.
  expect(of('fill')).toHaveLength(6)
  expect(of('fillText').map(text => text[0])).toEqual(['', '下一步', '', '开始', '结束'])
  // The arrow ends on the border of the card it points at, 55 points before its middle.
  expect(of('lineTo')[0]).toEqual([185, 45])
  const other = paint('graph LR\nA-->B', { ...palette, ink: '#fefefe', paper: '#101010' })
  expect(other.colors).toEqual(['#030303', '#0303031f', '#101010', '#fefefe'])
})

test('an edge that passes a rank bends around the card there, and carries its label at the bend', () => {
  const source = 'A --> B\nB -->|是| C\nB -.->|否| D\nC --> D'
  // A, B, C and D take a rank each. The edge from B to D takes the lane under C, so the chart is two lanes deep.
  expect(layoutDiagram('graph LR\n' + source)).toMatchObject({ width: 640, height: 180 })
  expect(layoutDiagram('graph TD\n' + source)).toMatchObject({ width: 320, height: 360 })
  const { of } = paint('graph LR\n' + source)
  expect(of('lineTo').some(([x, y]) => x === 400 && y === 135)).toBe(true)
  expect(of('fillText').find(text => text[0] === '否')).toEqual(['否', 400, 139.5, 120])
  // The edge to the next rank is a straight line, with its label on it.
  expect(of('fillText').find(text => text[0] === '是')).toEqual(['是', 320, 72, 120])
  // An edge back to the start of a chain goes around the node between them too. A plain chain keeps one lane.
  expect(layoutDiagram('graph LR\nA --> B\nB --> C\nC --> A')!.height).toBe(180)
  expect(paint('graph LR\nA --> B\nB --> C\nC --> A').of('lineTo').some(([x, y]) => x === 240 && y === 135)).toBe(true)
  expect(layoutDiagram('graph LR\nA --> B\nB --> C')!.height).toBe(90)
})

test('a sequence diagram lines its participants up over dashed lifelines and stacks their messages', () => {
  const source = 'sequenceDiagram\nparticipant U as 用户\nactor S as 服务\nU->>S: 请求\nS-->>U: 响应\nS->>S: 记录\nU-xS: 取消\nS-)U: 通知'
  const scene = layoutDiagram(source)!
  expect(scene.names).toEqual(['用户', '服务'])
  expect(scene.edges).toEqual([{ from: 0, to: 1, label: '请求', dashed: false }, { from: 1, to: 0, label: '响应', dashed: true },
    { from: 1, to: 1, label: '记录', dashed: false }, { from: 0, to: 1, label: '取消', dashed: false },
    { from: 1, to: 0, label: '通知', dashed: false }])
  expect([scene.width, scene.height]).toEqual([320, 78 + 44 * 5])
  const { of, colors } = paint(source)
  expect(colors).toEqual(['#010101', '#01010155', '#020202', '#030303', '#0303031f'])
  expect(of('arcTo')).toHaveLength(8)
  expect(of('setLineDash').filter(dash => String(dash[0]) === '3,4')).toHaveLength(2)
  expect(of('setLineDash').filter(dash => String(dash[0]) === '5,4')).toHaveLength(1)
  expect(of('fillText').map(text => text[0])).toEqual(['', '用户', '服务', '请求', '响应', '记录', '取消', '通知'])
  // Participants met in a message are added in the order they speak.
  expect(layoutDiagram('sequenceDiagram\nB->>A: hi')!.names).toEqual(['B', 'A'])
})

test('a pie chart gives each slice the next hue, a gap of the page and its share in the legend', () => {
  const source = 'pie showData title 语言占比\n"TypeScript" : 60\n"TSX": 30.5\n"其它": 9.5'
  const scene = layoutDiagram(source)!
  expect(scene.names).toEqual(['TypeScript', 'TSX', '其它'])
  expect([scene.width, scene.height]).toEqual([480, 236])
  const { of, colors } = paint(source)
  expect(colors).toEqual(['#010101', '#020202', '#030303', '#a1', '#a2', '#a3'])
  const arcs = of('arc') as number[][]
  expect(arcs.map(arc => arc.slice(0, 3))).toEqual([[116, 136, 84], [116, 136, 84], [116, 136, 84]])
  expect(arcs[0][3]).toBe(-Math.PI / 2)
  expect(arcs[1][3]).toBe(arcs[0][4])
  expect(Math.abs(arcs[2][4] - Math.PI * 1.5)).toBeLessThan(1e-9)
  expect(of('stroke')).toHaveLength(3)
  expect(of('fillText').map(text => text[0])).toEqual(['语言占比', 'TypeScript  60%', 'TSX  30.5%', '其它  9.5%'])
  // The title may stand on its own line. A single slice is a full disc without a gap.
  const one = paint('pie\ntitle 全部\n"唯一": 3')
  expect(one.of('fillText').map(text => text[0])).toEqual(['全部', '唯一  100%'])
  expect(one.of('stroke')).toHaveLength(0)
  expect(layoutDiagram('pie\n"N": 1')).toMatchObject({ width: 480, height: 200, names: ['N'] })
})

test('incomplete, excessive and unsupported syntax keeps editable code', () => {
  const slices = (n: number) => 'pie\n' + Array.from({ length: n }, (_, i) => `"s${i}": 1`).join('\n')
  expect(layoutDiagram(slices(8))).toBeDefined()
  for (const bad of ['graph LR', 'gantt\ntitle XX', 'stateDiagram\nA --> B', 'sequenceDiagram', 'sequenceDiagram\nA->>B',
    'sequenceDiagram\nparticipant A', 'sequenceDiagram\nloop Daily\nA->>B: Hi\nend', 'sequenceDiagram\nA->>B: Hi\nNote over A: x',
    'sequenceDiagram\n' + Array.from({ length: 27 }, (_, i) => `p${i}->>p${i + 1}: x`).join('\n'),
    'pie', 'pie title Only', 'pie\n"A": 0', 'pie\n"A": -1', 'pie\n"A": 1\nB: 2', 'pie\n"A": x', slices(9),
    'pie title ' + 'x'.repeat(161) + '\n"A": 1',
    'graph LR\nA --> B\nclick A "https://invalid.test"', 'graph LR\nA-->B\n'.padEnd(16385), 'graph LR\nA -->',
    'flowchart TD\n' + 'A-->B\n'.repeat(81), 'graph LR\nA[' + 'x'.repeat(161) + ']',
    'graph LR\n' + Array.from({ length: 49 }, (_, i) => 'x' + i).join('\n')])
    expect(layoutDiagram(bad)).toBeUndefined()
})

test('2x export keeps an unavailable renderer and over-budget diagram offline', async () => {
  expect(await diagramImage('bad')).toBeUndefined()
  expect(await diagramImage('graph LR\nA-->B-->C-->D-->E-->F-->G')).toBeUndefined()
  for (const [source, width, height] of [['graph LR\nA-->B', 640, 180], ['pie\n"A": 1\n"B": 2', 960, 400],
    ['sequenceDiagram\nA->>B: Hi', 640, 244]] as const) {
    const image = await diagramImage(source)
    if (image) {
      const view = new DataView(image.buffer)
      expect(view.getUint32(0)).toBe(0x89504e47)
      expect(view.getUint32(16)).toBe(width)
      expect(view.getUint32(20)).toBe(height)
    }
  }
})
