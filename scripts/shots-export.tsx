// Offscreen native canvas helper for `mise run shots`: renders docs/export-editorial.png (216 DPI) and
// docs/export-social.png (2x) from docs/sample.md using the platform's own OffscreenCanvas.
import { readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { Text, View, mount, signal } from 'nsh'
import { Input } from 'nsh/base'
import { loadPele } from '../src/diagram'
import { snapshotNodes } from '../src/export'
import { drawLong, drawPages, prepareAssets, printOf, releaseAssets } from '../src/pages'

const out = signal(''), status = signal('')
async function run() {
  status.set('working')
  try {
    await loadPele()
    const dir = out(), sample = join(dir, 'sample.md')
    const source = new TextDecoder().decode(await readFile(sample))
    const nodes = snapshotNodes(source, sample)
    const edPrint = printOf('editorial', 'pdf', { title: '雨后的湖面', words: 190 })
    const edAssets = await prepareAssets(nodes, false, true, edPrint.skin.look, 3)
    try {
      const pages = await drawPages(nodes, edAssets, undefined, edPrint.sheet, undefined, edPrint, { scale: 3 })
      if (pages.pictures[0]) await writeFile(join(dir, 'export-editorial.png'), pages.pictures[0])
    } finally { await releaseAssets(edAssets) }
    const scPrint = printOf('social', 'png', { title: '雨后的湖面', words: 190 })
    const scAssets = await prepareAssets(nodes, false, true, scPrint.skin.look, 2)
    try {
      const long = await drawLong(nodes, scAssets, scPrint.sheet, false, scPrint, 2)
      await writeFile(join(dir, 'export-social.png'), long.bytes)
    } finally { await releaseAssets(scAssets) }
    status.set('done')
  } catch (e) { status.set('error ' + String((e as Error)?.message ?? e)) }
}
mount(() => <View class="flex-1 gap-2 p-4">
  <Input testID="out" value={out()} onChange={e => out.set(e.value)} accessibilityLabel="Out" />
  <View testID="run" role="button" accessibilityLabel="Run" onPress={() => void run()}><Text>Run</Text></View>
  <Text testID="status">{status()}</Text>
</View>)
