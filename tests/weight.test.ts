import { expect, test } from 'nsh/test'
import { measure, weigh } from '../src/weight'
const line = 'The last train rolls into the valley.\n', times = (text: string, count: number) => text.repeat(count)
const table = (rows: number) => '| a | b |\n| :-- | --: |\n' + times('| 1 | 2 |\n', rows)

test('a document is weighed by its largest table and list, by all it is made of, and by its longest block', () => {
  const both = (text: string) => [weigh(text, false), weigh(text, true)]
  // Many small pieces are drawn as they come into view. One large one is laid out whole.
  expect(both(times(table(20) + '\nWords.\n\n', 200))).toEqual(['light', 'light'])
  expect(both(table(2900))).toEqual(['light', 'light'])
  expect(both(table(3100))).toEqual(['heavy', 'heavy'])
  expect(both(table(10_100))).toEqual(['beyond', 'beyond'])
  // However the rows are written: without a bar at their ends, or with nothing in them.
  expect(both('a | b\n- | -\n' + times('1 | 2\n', 3100))).toEqual(['heavy', 'heavy'])
  expect(both('|a|b|c|d|\n|-|-|-|-|\n' + times('|||||\n', 2100))).toEqual(['heavy', 'heavy'])
  expect(both(times('- item\n', 14_000))).toEqual(['light', 'light'])
  expect(both(times('- item\n', 16_000))).toEqual(['heavy', 'heavy'])
  // An item after an empty line is of the same list, and one after a paragraph is of the next.
  expect(both(times('1. item\n\n', 16_000))).toEqual(['heavy', 'heavy'])
  expect(both(times(times('- item\n', 8000) + '\nWords.\n\n', 2))).toEqual(['light', 'light'])
  expect(both(times(line + '\n', 30_000))).toEqual(['light', 'light'])
  expect(both(times(line + '\n', 50_000))).toEqual(['heavy', 'heavy'])
  // Every two empty lines more than one are a paragraph of the page.
  expect(both(times('\n', 70_000))).toEqual(['light', 'light'])
  expect(both(times('\n', 90_000))).toEqual(['heavy', 'heavy'])
  // The lines of one paragraph or one block of code cost more on Linux, and a paragraph on a single line nothing.
  for (const text of [times(line, 7000), '```js\n' + times(line, 7000) + '```\n']) expect(both(text)).toEqual(['light', 'heavy'])
  expect(both(times(line, 60_000))).toEqual(['heavy', 'beyond'])
  expect(both(line.trim().repeat(100_000))).toEqual(['light', 'light'])
  // It is the bytes that count: a line of Chinese weighs three times its characters.
  expect(weigh(times('山谷里的列车驶入车站，灯火通明，旅客依次下车离开了。\n', 5000), true)).toBe('heavy')
})

test('what stands in a block of code is text, and Windows and old Mac line ends count as lines', () => {
  const plain = { cells: 0, items: 0, layout: 0 }
  expect(measure('~~~\n' + times('| a | b |\n| - | - |\n- *x*\n\n', 100) + '~~~\n', false)).toEqual({ entries: 10, ...plain })
  // An unclosed fence reaches to the end, and a shorter one inside closes nothing.
  expect(measure('````\n```\n' + times('- x\n', 100), false)).toEqual({ entries: 10, ...plain })
  expect(measure('One *two* `three`.\n\n[a](b)\n', false)).toEqual({ entries: 50, ...plain })
  expect([weigh(times('- item\r\n', 16_000), false), weigh(times('- item\r', 16_000), false)]).toEqual(['heavy', 'heavy'])
  expect(weigh('first line\n' + times('- item\r', 16_000), false)).toBe('heavy')
  expect(weigh(times('plain prose line here.\n', 4000) + times('- item\r\n', 16_000), false)).toBe('heavy')
  expect(weigh('', false)).toBe('light')
})
