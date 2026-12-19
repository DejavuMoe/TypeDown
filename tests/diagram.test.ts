import { expect, test } from 'nsh/test'
import { layoutDiagram, diagramImage } from '../src/diagram'

test('flowcharts share layered geometry, labelled arrows, cycles and every direction', () => {
  const source = 'A[采样] --> B{数据有效？}\nB -->|是| C[(记录)]\nB -->|否| D["重新测量"]\nD -.-> A; C ==> C'
  const lr = layoutDiagram('flowchart LR\n%% comment\n' + source)!
  expect(lr.names).toEqual(['采样', '数据有效？', '(记录)', '重新测量'])
  expect(lr.edges[1].label).toBe('是')
  expect(lr.edges[3]).toEqual({ from: 3, to: 0, label: '', dashed: true })
  expect(lr.edges[4]).toMatchObject({ from: 2, to: 2 })
  expect(lr.width).toBeGreaterThan(lr.height)
  for (const direction of ['TB', 'TD', 'BT']) expect(layoutDiagram(`graph ${direction}\n` + source)!.width).toBeLessThan(lr.width)
  expect(layoutDiagram('graph RL\n' + source)).toMatchObject({ width: lr.width, height: lr.height })
})
test('incomplete, excessive and unsupported syntax keeps editable code', () => {
  for (const bad of ['graph LR', 'gantt\ntitle XX', 'sequenceDiagram\nA->>B: Hi', 'pie\n"N": 1', 'stateDiagram\nA --> B',
    'graph LR\nA --> B\nclick A "https://invalid.test"', 'graph LR\nA-->B\n'.padEnd(16385), 'graph LR\nA -->',
    'flowchart TD\n' + 'A-->B\n'.repeat(81), 'graph LR\nA[' + 'x'.repeat(161) + ']',
    'graph LR\n' + Array.from({ length: 49 }, (_, i) => 'x' + i).join('\n')])
    expect(layoutDiagram(bad)).toBeUndefined()
})
test('2x export keeps an unavailable renderer and over-budget diagram offline', async () => {
  expect(await diagramImage('bad')).toBeUndefined()
  expect(await diagramImage('graph LR\nA-->B-->C-->D-->E-->F-->G')).toBeUndefined()
  const image = await diagramImage('graph LR\nA-->B')
  if (image) {
    const view = new DataView(image.buffer)
    expect(view.getUint32(0)).toBe(0x89504e47)
    expect(view.getUint32(16)).toBe(640)
    expect(view.getUint32(20)).toBe(180)
  }
})
