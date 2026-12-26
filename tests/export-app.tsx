// What the UI tests open to see exports drawn by the platform's canvas: it reads `doc.md` and `long.md` from the
// folder typed into it, draws them as the export commands do in each of the four templates, and writes the files
// beside them (`doc.pdf` and `doc.png` are the Editorial ones, `doc-tech.pdf` the Tech Spec's and so on).
import { readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { Text, View, mount, signal } from 'nsh'
import { Input } from 'nsh/base'
import { snapshotNodes } from '../src/export'
import { buildPdfAsync } from '../src/pdf'
import { drawLong, drawPages, prepareAssets, printOf, releaseAssets } from '../src/pages'
import { templateIds, type TemplateId } from '../src/themes'
import type { ExportPageSize } from '../src/commands'

const folder = signal(''), status = signal('')
async function draw(name: string, kind: 'pdf' | 'png', id: TemplateId, file: string,
  options: { dpi?: number; pageSize?: ExportPageSize } = {}) {
  const path = join(folder(), name + '.md'), source = new TextDecoder().decode(await readFile(path))
  const scale = (options.dpi ?? 144) / 72
  const nodes = snapshotNodes(source, path), print = printOf(id, kind, { title: name, words: 120, pageSize: options.pageSize ?? 'a4' })
  const assets = await prepareAssets(nodes, false, true, print.skin.look, scale)
  try {
    if (kind === 'pdf') {
      const drawn = await drawPages(nodes, assets, undefined, print.sheet, undefined, print, { scale })
      const bytes = await buildPdfAsync(drawn.pictures, { title: name, width: print.sheet.width,
        height: print.sheet.height }, drawn.layers)
      await writeFile(join(folder(), file + '.pdf'), bytes)
      return { pages: drawn.pages, truncated: drawn.truncated, omitted: drawn.omitted }
    }
    const drawn = await drawLong(nodes, assets, print.sheet, false, print)
    await writeFile(join(folder(), file + '.png'), drawn.bytes)
    return { width: drawn.width, height: drawn.height, truncated: drawn.truncated, omitted: drawn.omitted }
  } finally { await releaseAssets(assets) }
}
async function run() {
  status.set('working')
  try {
    const result: Record<string, unknown> = { pdf: await draw('doc', 'pdf', 'editorial', 'doc'),
      pdf216: await draw('doc', 'pdf', 'editorial', 'doc-216', { dpi: 216 }),
      pdfLetter: await draw('doc', 'pdf', 'editorial', 'doc-letter', { dpi: 144, pageSize: 'letter' }),
      png: await draw('doc', 'png', 'editorial', 'doc'), long: await draw('long', 'png', 'editorial', 'long') }
    const templates: Record<string, unknown> = {}
    for (const id of templateIds) templates[id] = { pdf: await draw('doc', 'pdf', id, 'doc-' + id),
      png: await draw('doc', 'png', id, 'doc-' + id) }
    status.set('done ' + JSON.stringify({ ...result, templates }))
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
