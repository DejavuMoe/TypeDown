// What the UI tests open to see exports drawn by the platform's canvas: it reads `doc.md` and `long.md` from the
// folder typed into it, draws them as the export commands do, and writes the files beside them.
import { readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { Text, View, mount, signal } from 'nsh'
import { Input } from 'nsh/base'
import { snapshotNodes } from '../src/export'
import { buildPdf } from '../src/pdf'
import { A4, drawLong, drawPages, prepareAssets, releaseAssets } from '../src/pages'

const folder = signal(''), status = signal('')
async function draw(name: string, kind: 'pdf' | 'png') {
  const path = join(folder(), name + '.md'), source = new TextDecoder().decode(await readFile(path))
  const nodes = snapshotNodes(source, path), assets = await prepareAssets(nodes, false)
  try {
    if (kind === 'pdf') {
      const drawn = await drawPages(nodes, assets)
      await writeFile(join(folder(), name + '.pdf'), buildPdf(drawn.pictures, { title: name, width: A4.width,
        height: A4.height }))
      return { pages: drawn.pages, truncated: drawn.truncated, omitted: drawn.omitted }
    }
    const drawn = await drawLong(nodes, assets)
    await writeFile(join(folder(), name + '.png'), drawn.bytes)
    return { width: drawn.width, height: drawn.height, truncated: drawn.truncated, omitted: drawn.omitted }
  } finally { await releaseAssets(assets) }
}
async function run() {
  status.set('working')
  try {
    const result = { pdf: await draw('doc', 'pdf'), png: await draw('doc', 'png'), long: await draw('long', 'png') }
    status.set('done ' + JSON.stringify(result))
  } catch (e) {
    const text = `${(e as { code?: unknown })?.code ?? ''} ${(e as Error)?.message ?? e}`
    status.set(/ERR_FEATURE_UNAVAILABLE_ON_PLATFORM/.test(text) ? 'unavailable' : 'error ' + text)
  }
}
mount(() => <View class="flex-1 gap-2 p-4">
  <Input testID="folder" value={folder()} onChange={e => folder.set(e.value)} accessibilityLabel="Folder" />
  <View testID="run" role="button" accessibilityLabel="Run" onPress={() => void run()}><Text>Run</Text></View>
  <Text testID="status">{status()}</Text>
</View>)
