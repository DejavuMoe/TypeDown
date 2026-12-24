// How things of the interface move: where they start, where they end, and when they do not move at all.
import { expect, open, test } from 'nsh/test'
import { lessOf } from '../src/grow'

test('rows glide only while some of them go and the others keep their order', () => {
  const rows = ['a', 'b', 'c', 'd'], cases: [string, boolean][] = [['bd', true], ['', true], ['abcd', true], ['db', false], ['abx', false]]
  for (const [now, glides] of cases) expect([now, lessOf(rows, [...now])]).toEqual([now, glides])
})

test('a page comes from faint ink and from the side of its row, and one that follows at once is simply there', async () => {
  const start = async (reducedMotion: boolean) => { const app = await open('./motion-app.tsx', { reducedMotion })
    const told = () => app.texts().find(text => text.startsWith('at '))
    const read = async (id: string) => { await app.press('id:' + id); await app.waitUntil(() => !!told())
      return told()!.split(' ').slice(1).map(Number) }
    return { read, rest: async () => { await app.wait(700); expect(await read('tell')).toEqual([1, 0]) } } }
  const { read, rest } = await start(false)
  for (const [id, side] of [['down', 1], ['up', -1]] as const) { const [ink, way] = await read(id)
    expect([ink >= 0.3, ink < 1, Math.sign(way), Math.abs(way) <= 8]).toEqual([true, true, side, true]); await rest() }
  // The other view of a document comes from no side, and while a key is held the next page is there at once.
  const [ink, way] = await read('none'); expect([ink < 1, way]).toEqual([true, 0]); await rest()
  expect(await read('held')).toEqual([1, 0])
  expect(await (await start(true)).read('down')).toEqual([1, 0])
})
