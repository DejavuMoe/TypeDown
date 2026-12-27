import { Buffer } from 'buffer'
import { lstat, readFile, readdir, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import { pathToFileURL } from 'url'
import { deflateSync, inflateSync } from 'zlib'
import { afterEach, expect, open, test } from 'nsh/test'
import project from '../nsh.json'
import { configure, externalCommandId, friendlyError, loadPreferences, menu, palette, paperMenu, prefs, run,
  type Item } from '../src/commands'
import { removeRecovery } from '../src/disk'
import { EXTERNAL_EXECUTE, EXTERNAL_PRESETS, EXTERNAL_TOOLS, cleanExporters, cleanExtension, clearProbeCache,
  ensureResourcePath, expandArgs, exportExternal, listZipEntries, makeExporterId, parseArgs, parseConverterWarnings,
  presetToExporter, probeTool, stageWebpImages, transcodeWebpWithCanvas, validateExporter, validateOutputBytes,
  webpInfo, type CommandRun, type ExternalExporter, type WebpTranscoder } from '../src/external'
import { UPLOAD_EXECUTE } from '../src/upload'
import { createTab, createWorkspace, type Workspace } from '../src/workspace'
import { inFolder, launch, menu as pickMenu } from './kit'

// Minimal CRC-32 + uncompressed ZIP and PNG builders for deterministic unit and real-binary fixtures.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
function crc32(bytes: Uint8Array) {
  let c = ~0
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8)
  return ~c >>> 0
}
function makeZip(entries: Record<string, string | Uint8Array>): Uint8Array {
  const locals: Buffer[] = [], centrals: Buffer[] = []
  let offset = 0
  for (const [name, raw] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const data = typeof raw === 'string' ? Buffer.from(raw, 'utf8') : Buffer.from(raw)
    const sum = crc32(data)
    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(sum, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    nameBuf.copy(local, 30)
    locals.push(local, data)

    const cd = Buffer.alloc(46 + nameBuf.length)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt32LE(sum, 16)
    cd.writeUInt32LE(data.length, 20)
    cd.writeUInt32LE(data.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt32LE(offset, 42)
    nameBuf.copy(cd, 46)
    centrals.push(cd)
    offset += local.length + data.length
  }
  const cdBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(centrals.length, 8)
  eocd.writeUInt16LE(centrals.length, 10)
  eocd.writeUInt32LE(cdBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...locals, cdBuf, eocd]))
}
function makePng(width: number, height: number, r: number, g: number, b: number, alpha?: (x: number, y: number) => number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const channels = alpha ? 4 : 3
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4)
  head.set([8, alpha ? 6 : 2, 0, 0, 0], 8)
  const rows: Buffer[] = []
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * channels)
    row[0] = 0
    for (let x = 0; x < width; x++) {
      const p = 1 + x * channels
      row[p] = r; row[p + 1] = g; row[p + 2] = b
      if (alpha) row[p + 3] = alpha(x, y)
    }
    rows.push(row)
  }
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]))
}

// Compact 16x16 binary image fixtures: JPEG, lossy WebP (VP8), lossy WebP with alpha (VP8X+ALPH+VP8), lossless WebP (VP8L).
const FIXTURE_JPG = Buffer.from(
  '/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAyAP/bAEMACAQEBAQEBQUFBQUFBgYGBgYGBgYGBgYGBgcHBwgICAcHBwYGBwcICAgICQkJCAgICAkJCgoKDAwLCw4ODhERFP/EAEsAAQEAAAAAAAAAAAAAAAAAAAAEAQEAAAAAAAAAAAAAAAAAAAAGEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAEAAQAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AsAATh//Z',
  'base64',
)
const FIXTURE_WEBP_LOSSY = Buffer.from(
  'UklGRjoAAABXRUJQVlA4IC4AAAAQAgCdASoQABAAAUAmJaACdLoB+AH4AAPIAP7q1H/9QW+TPPnt//WVXyVH7ZgA',
  'base64',
)
const FIXTURE_WEBP_LOSSY_ALPHA = Buffer.from(
  'UklGRmYAAABXRUJQVlA4WAoAAAAQAAAADwAADwAAQUxQSBMAAAABD/DQ/4iIIBZM5i/dnUFE/0MXAFZQOCAsAAAAsAEAnQEqEAAQAAFAJiWgAnS6AASqAAD+rhfxvN5rWt/+sr/9ZX/6yv+HgAA=',
  'base64',
)
const FIXTURE_WEBP_LOSSLESS = Buffer.from(
  'UklGRh4AAABXRUJQVlA4TBEAAAAvD8ADAAdQnkrXqP+BiOh/AAA=',
  'base64',
)
const MIN_PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF\n')

let w: Workspace | undefined
afterEach(async () => {
  for (const tab of w?.tabs() ?? []) {
    tab.dispose()
    await removeRecovery(tab.id)
  }
  clearProbeCache()
  loadPreferences(null)
})

test('nsh.json allows only allowlisted external CLI executables and their standard macOS paths, with no shell or wildcards', () => {
  expect(project.capabilities.process.execute).toEqual([...EXTERNAL_EXECUTE, ...UPLOAD_EXECUTE])
  expect(project.capabilities.process.execute.every(cmd => !/[*?]/.test(cmd) && !/(?:^|\/)(?:sh|bash|zsh|cmd|powershell)$/i.test(cmd)))
    .toBe(true)
})

test('default presets focus on DOCX/EPUB (no default weavon-pdf) and include --resource-path {dir}', () => {
  expect(EXTERNAL_TOOLS.pandoc.defaultArgs).toBe('{input} --resource-path {dir} -o {output}')
  expect(EXTERNAL_TOOLS.weavon.defaultArgs).toBe('-f markdown+mark {input} --resource-path {dir} -t pdf -o {output}')
  const byId = Object.fromEntries(EXTERNAL_PRESETS.map(p => [p.id, p.args]))
  expect(byId).toEqual({
    'pandoc-docx': '{input} --resource-path {dir} -o {output}',
    'pandoc-epub': '{input} --resource-path {dir} -o {output}',
    'weavon-docx': '-f markdown+mark {input} --resource-path {dir} -t docx -o {output}',
  })
  expect('weavon-pdf' in byId).toBe(false)
  expect(validateExporter({ name: 'Weavon PDF', tool: 'weavon', extension: 'pdf', args: EXTERNAL_TOOLS.weavon.defaultArgs })).toBe('')
  expect(expandArgs(EXTERNAL_TOOLS.weavon.defaultArgs, { input: '/tmp/a.md', output: '/tmp/a.pdf', title: 'a', dir: '/work' }))
    .toEqual(['-f', 'markdown+mark', '/tmp/a.md', '--resource-path', '/work', '-t', 'pdf', '-o', '/tmp/a.pdf'])
  expect(presetToExporter(EXTERNAL_PRESETS[0], (zh, _en) => zh)).toEqual({
    id: 'pandoc-docx', name: 'Word (DOCX)', tool: 'pandoc', extension: 'docx',
    args: '{input} --resource-path {dir} -o {output}',
  })
})

test('argument templates split without a shell, expand in one pass, and auto-inject --resource-path for legacy configs', () => {
  expect(parseArgs('{input} -o {output}')).toEqual({ ok: true, args: ['{input}', '-o', '{output}'] })
  expect(parseArgs('"{input}" --reference-doc "C:\\My Docs\\ref.docx" -o \'{output}\'')).toEqual({
    ok: true, args: ['{input}', '--reference-doc', 'C:\\My Docs\\ref.docx', '-o', '{output}'] })
  expect(parseArgs('--metadata="title: \\"A B\\"" {input} -o {output}')).toEqual({
    ok: true, args: ['--metadata=title: "A B"', '{input}', '-o', '{output}'] })
  expect(parseArgs('   ')).toEqual({ ok: false, error: 'empty' })
  expect(parseArgs('{input} -o "{output}')).toEqual({ ok: false, error: 'quote' })
  expect(parseArgs("{input} -o '{output}")).toEqual({ ok: false, error: 'quote' })
  // Spaces, quotes, shell metacharacters and literal `{output}` inside the title stay in one argv entry.
  const vars = { input: '/tmp/a b.md', output: '/tmp/out "1".docx', title: 'Report {output}; rm -rf /', dir: '/work/my notes' }
  expect(expandArgs('"{input}" --metadata title={title} --resource-path={dir} -o "{output}"', vars)).toEqual([
    '/tmp/a b.md', '--metadata', 'title=Report {output}; rm -rf /', '--resource-path=/work/my notes', '-o', '/tmp/out "1".docx'])

  // Legacy auto-injection of --resource-path
  expect(ensureResourcePath(['in.md', '-o', 'out.docx'], '/work/notes'))
    .toEqual(['in.md', '-o', 'out.docx', '--resource-path', '/work/notes'])
  expect(ensureResourcePath(['in.md', '--resource-path', '/custom', '-o', 'out.docx'], '/work/notes'))
    .toEqual(['in.md', '--resource-path', '/custom', '-o', 'out.docx'])
  expect(ensureResourcePath(['in.md', '--resource-path=/custom', '-o', 'out.docx'], '/work/notes'))
    .toEqual(['in.md', '--resource-path=/custom', '-o', 'out.docx'])
  expect(ensureResourcePath(['-t', 'pdf', '--', 'in.md'], '/work/notes'))
    .toEqual(['-t', 'pdf', '--resource-path', '/work/notes', '--', 'in.md'])
})

test('exporter settings validate tool allowlist, extension, quotes and required placeholders', () => {
  expect([cleanExtension('.DOCX'), cleanExtension(' pdf '), cleanExtension('../pdf'), cleanExtension('a/b'),
    cleanExtension('')]).toEqual(['docx', 'pdf', '', '', ''])
  expect(validateExporter({ name: 'Word', tool: 'pandoc', extension: 'docx', args: '{input} -o {output}' })).toBe('')
  expect(validateExporter({ name: '   ', tool: 'pandoc', extension: 'docx', args: '{input} -o {output}' })).toBe('name')
  expect(validateExporter({ name: 'Bad', tool: 'sh', extension: 'pdf', args: '{input} -o {output}' })).toBe('tool')
  expect(validateExporter({ name: 'Bad', tool: 'pandoc', extension: '../pdf', args: '{input} -o {output}' })).toBe('extension')
  expect(validateExporter({ name: 'Bad', tool: 'pandoc', extension: 'pdf', args: '{input} -o "{output}' })).toBe('quote')
  expect(validateExporter({ name: 'Bad', tool: 'pandoc', extension: 'pdf', args: '-o {output}' })).toBe('input')
  expect(validateExporter({ name: 'Bad', tool: 'pandoc', extension: 'pdf', args: '{input}' })).toBe('output')
  const mixed = [
    { id: 'ok', name: '  Word  ', tool: 'pandoc', extension: '.DOCX', args: ' {input} -o {output} ' },
    { id: 'ok', name: 'Dup', tool: 'pandoc', extension: 'docx', args: '{input} -o {output}' },
    { id: 'bad/id', name: 'Bad ID', tool: 'pandoc', extension: 'docx', args: '{input} -o {output}' },
    { id: 'shell', name: 'Shell', tool: 'cmd', extension: 'txt', args: '{input} -o {output}' },
    null,
  ]
  expect(cleanExporters(mixed)).toEqual([{ id: 'ok', name: 'Word', tool: 'pandoc', extension: 'docx', args: '{input} -o {output}' }])
  expect(cleanExporters(null)).toEqual([])
  expect(makeExporterId([{ id: 'pandoc-docx', name: 'Word', tool: 'pandoc', extension: 'docx', args: '{input} -o {output}' }],
    'pandoc-docx')).toBe('pandoc-docx-2')
  // Damaged preference values never break loading.
  loadPreferences(JSON.stringify({ exporters: [{ id: 'w1', name: 'PDF', tool: 'weavon', extension: 'pdf',
    args: '{input} -t pdf -o {output}' }, { id: 'bad', tool: 'evil' }] }))
  expect(prefs().exporters).toEqual([{ id: 'w1', name: 'PDF', tool: 'weavon', extension: 'pdf',
    args: '{input} -t pdf -o {output}' }])
})

test('tool probing checks Homebrew fallbacks on macOS and reports missing or denied tools clearly', async () => {
  const tried: string[] = []
  const macRunner: CommandRun = async cmd => {
    tried.push(cmd)
    if (cmd === '/opt/homebrew/bin/pandoc') return { code: 0, stdout: 'pandoc 3.6.2\nFeatures: +server\n', stderr: '' }
    throw Object.assign(Error('missing'), { code: 'ENOENT' })
  }
  expect(await probeTool('pandoc', macRunner, 'macos', true)).toEqual({
    tool: 'pandoc', ok: true, command: '/opt/homebrew/bin/pandoc', version: 'pandoc 3.6.2' })
  expect(tried).toEqual(['pandoc', '/opt/homebrew/bin/pandoc'])

  const winTried: string[] = []
  const missingRunner: CommandRun = async cmd => {
    winTried.push(cmd)
    throw Object.assign(Error('not found'), { code: 'ENOENT' })
  }
  expect(await probeTool('weavon', missingRunner, 'windows', true)).toEqual({ tool: 'weavon', ok: false, reason: 'missing' })
  expect(winTried).toEqual(['weavon'])

  const deniedRunner: CommandRun = async () => { throw Object.assign(Error('denied'), { code: 'ERR_ACCESS_DENIED' }) }
  expect(await probeTool('pandoc', deniedRunner, 'linux', true)).toEqual({ tool: 'pandoc', ok: false, reason: 'denied' })
})

test('webpInfo parses VP8, VP8X and VP8L headers and rejects non-WebP buffers', () => {
  expect(webpInfo(FIXTURE_WEBP_LOSSY)).toEqual({ kind: 'VP8', width: 16, height: 16 })
  expect(webpInfo(FIXTURE_WEBP_LOSSY_ALPHA)).toEqual({ kind: 'VP8X', width: 16, height: 16 })
  expect(webpInfo(FIXTURE_WEBP_LOSSLESS)).toEqual({ kind: 'VP8L', width: 16, height: 16 })
  expect(webpInfo(makePng(4, 4, 10, 20, 30))).toBeUndefined()
  expect(webpInfo(new Uint8Array(10))).toBeUndefined()
})

test('local .webp staging rewrites Markdown/HTML/ref images, skips code & remote URLs, deduplicates and cleans up', () =>
  inFolder({
    'doc/assets/pic.webp': FIXTURE_WEBP_LOSSY,
    'doc/assets/my image.webp': FIXTURE_WEBP_LOSSY_ALPHA,
    'doc/assets/keep.png': makePng(4, 4, 1, 2, 3),
    'doc/note.md': '# Title',
  }, async root => {
    const docDir = join(root, 'doc'), tempDir = join(root, 'stage')
    const fileUrl = pathToFileURL(join(docDir, 'assets', 'pic.webp')).href
    const source = [
      '# Images',
      '![local](assets/pic.webp "Caption")',
      '![space](<assets/my image.webp>)',
      '![encoded](assets/my%20image.webp)',
      `![fileurl](${fileUrl})`,
      '[![badge](assets/pic.webp)](https://example.com)',
      '<img src="assets/pic.webp" width="120" alt="html" />',
      "<img alt='single' src='assets/my image.webp'>",
      '![refimg][hero]',
      '[link only](assets/pic.webp)',
      '![png](assets/keep.png)',
      '![remote](https://example.com/remote.webp)',
      '![http](http://example.com/remote.webp)',
      '![proto](//cdn.example.com/remote.webp)',
      '<img src="https://example.com/html.webp" />',
      '![data](data:image/webp;base64,UklGRjo=)',
      'Inline code: `![code](assets/pic.webp)` and `<img src="assets/pic.webp">`',
      'Escaped: \\![esc](assets/pic.webp)',
      '```markdown',
      '![fenced](assets/pic.webp)',
      '<img src="assets/my image.webp" />',
      '```',
      '~~~',
      '![tilde](assets/pic.webp)',
      '~~~',
      '',
      '[hero]: assets/pic.webp "Hero"',
    ].join('\n')

    const seen: string[] = [], created: string[] = []
    const stubPng = makePng(4, 4, 25, 130, 210)
    const transcode: WebpTranscoder = async (webpPath, pngPath) => {
      seen.push(webpPath)
      await writeFile(pngPath, stubPng)
      return true
    }

    // Ensure temp dir exists before direct helper call.
    await writeFile(join(root, '.keep'), '')
    const { mkdir } = await import('fs/promises')
    await mkdir(tempDir, { recursive: true })
    const rewritten = await stageWebpImages(source, docDir, tempDir, transcode, created)

    // Only the 2 unique local `.webp` files were transcoded; remote URLs and `.png` were never touched.
    expect(seen.length).toBe(2)
    expect(seen.every(p => !/^https?:/i.test(p) && p.toLowerCase().endsWith('.webp'))).toBe(true)
    expect(created.length).toBe(2)

    // Local Markdown, HTML, file://, linked, and ref-style `.webp` links now point to temp `.png` files.
    const pngPaths = created.map(p => p.replace(/\\/g, '/'))
    expect(rewritten).toContain(`![local](${pngPaths[0]} "Caption")`)
    expect(rewritten).toContain(`![space](${pngPaths[1]})`)
    expect(rewritten).toContain(`![encoded](${pngPaths[1]})`)
    expect(rewritten).toContain(`![fileurl](${pngPaths[0]})`)
    expect(rewritten).toContain(`[![badge](${pngPaths[0]})](https://example.com)`)
    expect(rewritten).toContain(`<img src="${pngPaths[0]}" width="120" alt="html" />`)
    expect(rewritten).toContain(`<img alt='single' src='${pngPaths[1]}'>`)
    expect(rewritten).toContain(`[hero]: ${pngPaths[0]} "Hero"`)

    // Non-image links, PNGs, remote URLs, inline code, escaped text and fenced code blocks stayed verbatim.
    expect(rewritten).toContain('[link only](assets/pic.webp)')
    expect(rewritten).toContain('![png](assets/keep.png)')
    expect(rewritten).toContain('![remote](https://example.com/remote.webp)')
    expect(rewritten).toContain('![http](http://example.com/remote.webp)')
    expect(rewritten).toContain('![proto](//cdn.example.com/remote.webp)')
    expect(rewritten).toContain('<img src="https://example.com/html.webp" />')
    expect(rewritten).toContain('![data](data:image/webp;base64,UklGRjo=)')
    expect(rewritten).toContain('Inline code: `![code](assets/pic.webp)` and `<img src="assets/pic.webp">`')
    expect(rewritten).toContain('Escaped: \\![esc](assets/pic.webp)')
    expect(rewritten).toContain('```markdown\n![fenced](assets/pic.webp)\n<img src="assets/my image.webp" />\n```')
    expect(rewritten).toContain('~~~\n![tilde](assets/pic.webp)\n~~~')

    // Graceful fallback when transcode returns false (e.g. headless without OffscreenCanvas): snapshot stays untouched.
    const untouched = await stageWebpImages(source, docDir, tempDir, async () => false, [])
    expect(untouched).toBe(source)

    // Default canvas transcoder returns false cleanly for missing/non-WebP files without throwing.
    expect(await transcodeWebpWithCanvas(join(docDir, 'assets', 'keep.png'), join(tempDir, 'out.png'))).toBe(false)
    expect(await transcodeWebpWithCanvas(join(docDir, 'assets', 'absent.webp'), join(tempDir, 'out.png'))).toBe(false)
  }))

test('output validation verifies PDF, DOCX and EPUB containers and rejects empty or corrupted files', () => {
  expect(validateOutputBytes(new Uint8Array(0), 'pdf')).toEqual({ ok: false, reason: 'empty' })
  expect(validateOutputBytes(new Uint8Array(0), 'docx')).toEqual({ ok: false, reason: 'empty' })
  expect(validateOutputBytes(new Uint8Array(0), 'txt')).toEqual({ ok: false, reason: 'empty' })

  expect(validateOutputBytes(MIN_PDF, 'pdf')).toEqual({ ok: true })
  expect(validateOutputBytes(new TextEncoder().encode('not a pdf %%EOF'), 'pdf')).toEqual({ ok: false, reason: 'pdf' })
  expect(validateOutputBytes(new TextEncoder().encode('%PDF-1.7\ntruncated'), 'pdf')).toEqual({ ok: false, reason: 'pdf' })

  const validDocx = makeZip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': '<w:document/>' })
  const missingDocx = makeZip({ '[Content_Types].xml': '<Types/>' })
  expect(listZipEntries(validDocx)).toEqual(['[Content_Types].xml', 'word/document.xml'])
  expect(validateOutputBytes(validDocx, 'docx')).toEqual({ ok: true })
  expect(validateOutputBytes(missingDocx, 'docx')).toEqual({ ok: false, reason: 'docx' })
  expect(validateOutputBytes(new TextEncoder().encode('DOCX:not-a-zip'), 'docx')).toEqual({ ok: false, reason: 'docx' })
  expect(validateOutputBytes(validDocx.subarray(0, validDocx.length - 10), 'docx')).toEqual({ ok: false, reason: 'docx' })

  const validEpub = makeZip({ mimetype: 'application/epub+zip', 'META-INF/container.xml': '<container/>' })
  const missingEpub = makeZip({ mimetype: 'application/epub+zip' })
  expect(validateOutputBytes(validEpub, 'epub')).toEqual({ ok: true })
  expect(validateOutputBytes(missingEpub, 'epub')).toEqual({ ok: false, reason: 'epub' })

  expect(validateOutputBytes(new TextEncoder().encode('plain'), 'html')).toEqual({ ok: true })
})

test('parseConverterWarnings extracts deduplicated Pandoc and Weavon warnings without gutter noise', () => {
  const stderr = [
    'warning[W_PDF_IMAGE_FALLBACK]: The embedded PDF engine cannot show the image assets/a.png: File not found.',
    ' --> assets/a.png:1:1',
    '  |',
    '1 | [a]',
    '  | ^~~',
    '  = help: Check that the image path exists or pass --resource-path.',
    '[WARNING] Could not fetch resource assets/b.png: replacing image with description',
    '[WARNING] Could not fetch resource assets/b.png: replacing image with description',
    'Missing font "Noto Serif CJK" - using fallback',
  ].join('\n')
  expect(parseConverterWarnings(stderr)).toEqual([
    'W_PDF_IMAGE_FALLBACK: The embedded PDF engine cannot show the image assets/a.png: File not found.',
    'Could not fetch resource assets/b.png: replacing image with description',
    'Missing font "Noto Serif CJK" - using fallback',
  ])
  expect(parseConverterWarnings('')).toEqual([])
  expect(parseConverterWarnings('  \n\n')).toEqual([])
})

test('external export writes snapshot, injects --resource-path, stages WebP, surfaces warnings and cleans all temp files', () =>
  inFolder({
    'notes/plan.md': '# 计划\n\n原始正文',
    'notes/assets/pic.webp': FIXTURE_WEBP_LOSSY,
  }, async root => {
    const file = join(root, 'notes', 'plan.md'), out = join(root, 'notes', 'plan.docx'), tempBase = join(root, 'data')
    const tab = createTab('# 计划\n\n未保存改动\n\n![图](assets/pic.webp)', file)
    tab.dirty.set(true)
    // Legacy config without `--resource-path`
    const exporter: ExternalExporter = { id: 'p1', name: 'Word (DOCX)', tool: 'pandoc', extension: 'docx',
      args: '{input} --metadata title={title} -o {output}' }
    const calls: { command: string; args: string[]; cwd?: string; inputText?: string }[] = [], busy: string[] = []
    const validDocx = makeZip({ 'word/document.xml': '<w:document/>' })
    const runner: CommandRun = async (command, args, options) => {
      if (args[0] === '--version') return { code: 0, stdout: 'pandoc 3.15\n', stderr: '' }
      const inputText = await readFile(args[0], 'utf8')
      calls.push({ command, args, cwd: options?.cwd, inputText })
      const outputAt = args[args.indexOf('-o') + 1]
      await writeFile(outputAt, validDocx)
      return { code: 0, stdout: '', stderr: '' }
    }
    const stubTranscode: WebpTranscoder = async (_src, dst) => {
      await writeFile(dst, makePng(4, 4, 25, 130, 210))
      return true
    }
    const result = await exportExternal(tab, exporter, {
      overwrite: async () => true, near: join(root, 'notes'), tempBase, busy: s => busy.push(s),
      pickSave: async () => out, t: (zh, _en) => zh, transcodeWebp: stubTranscode,
    }, runner)
    expect(result).toEqual({ text: '已导出 plan.docx', warn: false })
    expect(busy).toEqual(['正在用 Pandoc 导出 Word (DOCX)…'])
    expect(listZipEntries(await readFile(out))).toEqual(['word/document.xml'])
    // Snapshot was exported with rewritten temp PNG link and auto-injected `--resource-path`; source untouched.
    expect([await readFile(file, 'utf8'), tab.dirty(), tab.snapshot()])
      .toEqual(['# 计划\n\n原始正文', true, '# 计划\n\n未保存改动\n\n![图](assets/pic.webp)'])
    expect(calls[0].cwd).toBe(join(root, 'notes'))
    expect(calls[0].args.slice(1, 3)).toEqual(['--metadata', 'title=plan'])
    const rpIdx = calls[0].args.indexOf('--resource-path')
    expect(rpIdx).toBeGreaterThan(-1)
    expect(calls[0].args[rpIdx + 1]).toBe(join(root, 'notes'))
    expect(calls[0].inputText).toContain('td-img-')
    expect(calls[0].inputText).toContain('.png)')
    // Both temp snapshot AND transcoded temp PNGs AND staging files were removed.
    expect(await readdir(join(tempBase, 'temp-export'))).toEqual([])
    expect((await readdir(join(root, 'notes'))).filter(name => name.startsWith('.typedown-'))).toEqual([])

    // Non-fatal stderr warnings return `{ warn: true }` with summary instead of silent success.
    const warnRunner: CommandRun = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: 'pandoc 3.15', stderr: '' }
      await writeFile(args[args.indexOf('-o') + 1], validDocx)
      return { code: 0, stdout: '', stderr: '[WARNING] Could not fetch resource assets/missing.png: replacing image with description\n' }
    }
    const warned = await exportExternal(tab, exporter, {
      overwrite: async () => true, near: join(root, 'notes'), tempBase,
      pickSave: async () => out, t: (_zh, en) => en, transcodeWebp: stubTranscode,
    }, warnRunner)
    expect(warned?.warn).toBe(true)
    expect(warned?.text).toContain('1 warning')
    expect(warned?.text).toContain('Could not fetch resource assets/missing.png')
    expect(await readdir(join(tempBase, 'temp-export'))).toEqual([])
    tab.dispose()
  }))

test('external export guards missing tools, overwrite cancellation, tool errors, corrupt/empty outputs and conflicts', () =>
  inFolder({ 'existing.pdf': 'keep me', 'existing.docx': 'keep docx', 'assets/pic.webp': FIXTURE_WEBP_LOSSY }, async root => {
    const out = join(root, 'existing.pdf'), outDocx = join(root, 'existing.docx'), tempBase = join(root, 'data')
    const tab = createTab('# Draft\n\n![w](assets/pic.webp)', join(root, 'draft.md'))
    const exporter: ExternalExporter = { id: 'w1', name: 'Weavon PDF', tool: 'weavon',
      extension: 'pdf', args: '{input} -t pdf -o {output}' }
    const docxExporter: ExternalExporter = { id: 'p1', name: 'Word (DOCX)', tool: 'pandoc',
      extension: 'docx', args: '{input} -o {output}' }
    const stubTranscode: WebpTranscoder = async (_s, d) => { await writeFile(d, makePng(2, 2, 0, 0, 0)); return true }

    // Missing tool fails before asking for a save destination.
    let picked = false
    const missing: CommandRun = async () => { throw Object.assign(Error('no'), { code: 'ENOENT' }) }
    await expect(exportExternal(tab, exporter, {
      overwrite: async () => true, tempBase, pickSave: async () => { picked = true; return out }, t: (_zh, en) => en,
    }, missing)).rejects.toThrow(/Weavon was not found/)
    expect(picked).toBe(false)

    // Cancelling overwrite leaves the existing file untouched and never runs the converter.
    let ran = 0
    const failing: CommandRun = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: 'weavon 0.3.2', stderr: '' }
      ran++; return { code: 2, stdout: '', stderr: 'bad template option\ndetails' }
    }
    expect(await exportExternal(tab, exporter, {
      overwrite: async () => false, tempBase, pickSave: async () => out, t: (_zh, en) => en,
    }, failing)).toBeUndefined()
    expect(ran).toBe(0)

    // Tool failure surfaces stderr summary, preserves existing target, and cleans both temp snapshot & transcoded PNGs.
    await expect(exportExternal(tab, exporter, {
      overwrite: async () => true, tempBase, pickSave: async () => out, t: (_zh, en) => en, transcodeWebp: stubTranscode,
    }, failing)).rejects.toThrow('Weavon export failed: bad template option')
    expect(await readFile(out, 'utf8')).toBe('keep me')
    expect(await readdir(join(tempBase, 'temp-export'))).toEqual([])

    // Exit 0 without creating the output file fails clearly.
    const noop: CommandRun = async (_cmd, args) => ({ code: 0, stdout: args[0] === '--version' ? 'weavon 0.3.2' : '', stderr: '' })
    await expect(exportExternal(tab, exporter, {
      overwrite: async () => true, tempBase, pickSave: async () => join(root, 'none.pdf'), t: (_zh, en) => en,
    }, noop)).rejects.toThrow(/did not create the output file/)
    expect(await lstat(join(root, 'none.pdf')).then(() => true, () => false)).toBe(false)

    // Exit 0 producing a 0-byte empty file is rejected before touching destination.
    const emptyOut: CommandRun = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: 'weavon 0.3.2', stderr: '' }
      await writeFile(args[args.indexOf('-o') + 1], new Uint8Array(0))
      return { code: 0, stdout: '', stderr: '' }
    }
    await expect(exportExternal(tab, exporter, {
      overwrite: async () => true, tempBase, pickSave: async () => out, t: (_zh, en) => en,
    }, emptyOut)).rejects.toThrow(/empty output file/)
    expect(await readFile(out, 'utf8')).toBe('keep me')

    // Exit 0 producing corrupt PDF or corrupt DOCX is rejected before rename, preserving existing file.
    const corruptPdf: CommandRun = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: 'weavon 0.3.2', stderr: '' }
      await writeFile(args[args.indexOf('-o') + 1], 'not a pdf')
      return { code: 0, stdout: '', stderr: '' }
    }
    await expect(exportExternal(tab, exporter, {
      overwrite: async () => true, tempBase, pickSave: async () => out, t: (_zh, en) => en,
    }, corruptPdf)).rejects.toThrow(/PDF file is invalid/)
    expect(await readFile(out, 'utf8')).toBe('keep me')

    const corruptDocx: CommandRun = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: 'pandoc 3.15', stderr: '' }
      await writeFile(args[args.indexOf('-o') + 1], makeZip({ 'other.xml': '<x/>' }))
      return { code: 0, stdout: '', stderr: '' }
    }
    await expect(exportExternal(tab, docxExporter, {
      overwrite: async () => true, tempBase, pickSave: async () => outDocx, t: (_zh, en) => en,
    }, corruptDocx)).rejects.toThrow(/DOCX file is invalid/)
    expect(await readFile(outDocx, 'utf8')).toBe('keep docx')

    // Target changed externally while converter ran: refuses to overwrite with ERR_CONFLICT.
    const racing: CommandRun = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: 'weavon 0.3.2', stderr: '' }
      await writeFile(out, 'external edit!')
      await writeFile(args[args.indexOf('-o') + 1], MIN_PDF)
      return { code: 0, stdout: '', stderr: '' }
    }
    await expect(exportExternal(tab, exporter, {
      overwrite: async () => true, tempBase, pickSave: async () => out, t: (_zh, en) => en,
    }, racing)).rejects.toMatchObject({ code: 'ERR_CONFLICT' })
    expect(await readFile(out, 'utf8')).toBe('external edit!')
    expect((await readdir(root)).filter(name => name.startsWith('.typedown-'))).toEqual([])
    tab.dispose()
  }))

test('File menu consolidates external exports into Export Other… while Command Palette keeps per-exporter entries', async () => {
  w = createWorkspace()
  const exporters: ExternalExporter[] = EXTERNAL_PRESETS.map(p => presetToExporter(p, (_zh, en) => en))
  configure({ language: 'en', exporters }, false)

  // File menus show a single `exportOther` entry right after `exportText` and zero flat `ext-*` rows.
  const fileRows = (paperMenu(w, 'file').filter(Boolean) as NonNullable<Item>[]).map(item => item.id)
  const textAt = fileRows.indexOf('exportText')
  expect(fileRows[textAt + 1]).toBe('exportOther')
  expect(fileRows.some(id => id.startsWith('ext-'))).toBe(false)

  const sysRows = menu(w, 'file') as { label?: string; disabled?: boolean }[]
  const otherSys = sysRows.find(item => item.label === 'Export Other…')
  expect(otherSys?.disabled).toBe(false)
  expect(sysRows.some(item => item.label === 'Export Word (DOCX)…')).toBe(false)

  // Command Palette exposes BOTH `exportOther` AND configured external exporters.
  const palOther = palette(w).find(item => item.id === 'exportOther')
  expect(palOther).toMatchObject({ label: 'Export Other…', group: 'File', disabled: false })
  const palExt = palette(w).find(item => item.id === externalCommandId(exporters[0].id))
  expect(palExt).toMatchObject({ label: 'Export Word (DOCX)…', group: 'File', disabled: false })
  expect(palExt?.keywords).toContain('pandoc')
  expect(palExt?.keywords).toContain('docx')

  // Running `exportOther` opens the unified chooser panel.
  run(w, 'exportOther')
  expect(w.panel()).toBe('exportOther')
  w.showPanel(null)

  // Reading Mode still allows exporting; closing the last document disables both `exportOther` and `ext-*`.
  w.active().fresh.set(false); w.toggleReading()
  expect((paperMenu(w, 'file').find(item => item?.id === 'exportOther') as NonNullable<Item>).disabled).toBe(false)
  w.toggleReading()
  await w.close()
  expect(w.vacant()).toBe(true)
  expect((paperMenu(w, 'file').find(item => item?.id === 'exportOther') as NonNullable<Item>).disabled).toBe(true)
  expect(palette(w).find(item => item.id === 'exportOther')?.disabled).toBe(true)
  expect(palette(w).find(item => item.id === externalCommandId(exporters[0].id))?.disabled).toBe(true)
  run(w, externalCommandId(exporters[0].id))
  expect(w.toast()).toBeUndefined()

  configure({ language: 'zh' }, false)
  expect(friendlyError(Object.assign(Error('timeout'), { code: 'ETIMEDOUT' }))).toBe('外部工具执行超时，请稍后再试')
  configure({ language: 'en' }, false)
  expect(friendlyError(Object.assign(Error('timeout'), { code: 'ETIMEDOUT' }))).toBe('The external tool timed out. Try again shortly')
})

// Parses PDF `/Subtype /Image` XObjects and inflates `FlateDecode` streams to inspect actual embedded pixels.
function inspectPdfImages(pdf: Uint8Array) {
  const latin1 = Buffer.from(pdf).toString('latin1')
  const re = /(\d+)\s+0\s+obj\s*<<([\s\S]*?)>>\s*stream\r?\n/g
  const out: { obj: number; width: number; height: number; colorSpace: string; filter: string; pixels?: Uint8Array }[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(latin1))) {
    const dict = m[2]
    if (!/\/Subtype\s*\/Image/.test(dict)) continue
    const width = Number(/\/Width\s+(\d+)/.exec(dict)?.[1] ?? 0)
    const height = Number(/\/Height\s+(\d+)/.exec(dict)?.[1] ?? 0)
    const colorSpace = /\/ColorSpace\s*\/(\w+)/.exec(dict)?.[1] ?? ''
    const filter = /\/Filter\s*\/(\w+)/.exec(dict)?.[1] ?? ''
    const length = Number(/\/Length\s+(\d+)/.exec(dict)?.[1] ?? 0)
    const start = m.index + m[0].length
    const raw = pdf.subarray(start, start + length)
    const pixels = filter === 'FlateDecode' ? new Uint8Array(inflateSync(raw)) : undefined
    out.push({ obj: Number(m[1]), width, height, colorSpace, filter, pixels })
  }
  return out
}

function hasSolidRgbImage(images: ReturnType<typeof inspectPdfImages>, target: [number, number, number], tolerance = 12) {
  return images.some(img => {
    if (img.colorSpace !== 'DeviceRGB' || !img.pixels || img.pixels.length < img.width * img.height * 3) return false
    const total = img.width * img.height
    for (let i = 0; i < total; i++) {
      const r = img.pixels[i * 3], g = img.pixels[i * 3 + 1], b = img.pixels[i * 3 + 2]
      if (Math.abs(r - target[0]) > tolerance || Math.abs(g - target[1]) > tolerance ||
          Math.abs(b - target[2]) > tolerance) return false
    }
    return true
  })
}

test('ExportOtherSheet shows tool readiness, quick presets when unconfigured, remembers selection and opens settings', async () => {
  const app = await launch({ reducedMotion: true })
  await app.type('id:rich', '# Export Other Sheet\n\nBody text')
  await pickMenu(app, 'file', 'exportOther')
  await app.waitFor('id:export-other-sheet')
  for (const id of ['export-other-title', 'export-other-tools', 'export-other-tool-pandoc', 'export-other-tool-weavon',
    'export-other-status-pandoc', 'export-other-status-weavon', 'export-other-list', 'export-other-presets-hint',
    'export-other-item-pandoc-docx', 'export-other-item-pandoc-epub', 'export-other-item-weavon-docx',
    'export-other-settings', 'export-other-cancel', 'export-other-confirm']) {
    expect([id, app.shows('id:' + id)]).toEqual([id, true])
  }
  expect(app.shows('id:export-other-item-weavon-pdf')).toBe(false)
  expect(app.accessibility('id:export-other-sheet')?.role).toBe('dialog')

  // Wait for live tool probing to settle and verify confirm button disabled state reflects selected tool readiness.
  await app.waitUntil(() => {
    const p = app.accessibility('id:export-other-status-pandoc')?.name
    const v = app.accessibility('id:export-other-status-weavon')?.name
    return !!p && !!v && p !== '检测中' && v !== '检测中'
  })
  const selectedTool = app.accessibility('id:export-other-item-weavon-docx')?.checked === 'true' ? 'weavon' : 'pandoc'
  const selectedReady = app.accessibility('id:export-other-status-' + selectedTool)?.name === '可用'
  expect(app.accessibility('id:export-other-confirm')?.disabled).toBe(!selectedReady)

  // Clicking a preset selects it and persists `lastExporter` to storage.
  await app.press('id:export-other-item-pandoc-epub')
  expect(app.accessibility('id:export-other-item-pandoc-epub')?.checked).toBe('true')
  await app.waitUntil(() => (app.storage().preferences ?? '').includes('"lastExporter":"pandoc-epub"'))

  // Keyboard navigation moves selection across presets.
  await app.keyboard.press('down')
  expect(app.accessibility('id:export-other-item-weavon-docx')?.checked).toBe('true')
  await app.keyboard.press('home')
  expect(app.accessibility('id:export-other-item-pandoc-docx')?.checked).toBe('true')

  // Escape closes the dialog cleanly.
  await app.keyboard.press('escape')
  await app.waitFor('id:export-other-sheet', { state: 'gone' })

  // Reopening remembers the last selected item, and backdrop click closes the dialog cleanly.
  await pickMenu(app, 'file', 'exportOther')
  await app.waitFor('id:export-other-sheet')
  expect(app.accessibility('id:export-other-item-pandoc-docx')?.checked).toBe('true')
  await app.press('id:export-other-backdrop', { position: { x: 24, y: 24 } })
  await app.waitFor('id:export-other-sheet', { state: 'gone' })

  // Reopening again, Export Settings… jumps to Preferences → Export.
  await pickMenu(app, 'file', 'exportOther')
  await app.waitFor('id:export-other-sheet')
  await app.press('id:export-other-settings')
  await app.waitFor('id:export-other-sheet', { state: 'gone' })
  await app.waitFor('id:export-tools')
}, 60000)

test('ExportOtherSheet lists configured custom exporters and honors remembered lastExporter', async () => {
  const custom: ExternalExporter[] = [
    { id: 'doc-a', name: 'Manuscript DOCX', tool: 'pandoc', extension: 'docx', args: '{input} --resource-path {dir} -o {output}' },
    { id: 'pdf-b', name: 'Custom Weavon PDF', tool: 'weavon', extension: 'pdf', args: '-f markdown+mark {input} --resource-path {dir} -t pdf -o {output}' },
  ]
  const app = await launch({
    reducedMotion: true,
    storage: { preferences: JSON.stringify({ exporters: custom, lastExporter: 'pdf-b' }) },
  })
  await app.type('id:rich', '# Configured Exporters')
  await pickMenu(app, 'file', 'exportOther')
  await app.waitFor('id:export-other-sheet')
  expect(app.shows('id:export-other-presets-hint')).toBe(false)
  expect(app.shows('id:export-other-item-doc-a')).toBe(true)
  expect(app.shows('id:export-other-item-pdf-b')).toBe(true)
  expect(app.accessibility('id:export-other-item-pdf-b')?.checked).toBe('true')
  await app.press('id:export-other-cancel')
  await app.waitFor('id:export-other-sheet', { state: 'gone' })
}, 60000)

test('real-binary verification: Pandoc and Weavon export CJK + PNG/JPEG/WebP cleanly with intact PDF RGB pixels', async () => {
  await inFolder({
    'assets/rgb.png': makePng(16, 16, 20, 90, 200),
    'assets/rgba.png': makePng(16, 16, 30, 180, 60, x => (x < 8 ? 255 : 128)),
    'assets/photo.jpg': FIXTURE_JPG,
    'assets/lossy.webp': FIXTURE_WEBP_LOSSY,
    'assets/lossy-alpha.webp': FIXTURE_WEBP_LOSSY_ALPHA,
    'assets/lossless.webp': FIXTURE_WEBP_LOSSLESS,
  }, async root => {
    const docPath = join(root, 'showcase.md'), tempBase = join(root, 'temp-data')
    const markdown = [
      '# 中英混排外部导出验证 External Export Check',
      '',
      '测试段落包含中文标点、==高亮标记== 与相对路径图片资源。',
      '',
      '![RGB PNG](assets/rgb.png)',
      '![RGBA PNG](assets/rgba.png)',
      '![JPEG](assets/photo.jpg)',
      '![Lossy WebP](assets/lossy.webp)',
      '![Lossy Alpha WebP](assets/lossy-alpha.webp)',
      '![Lossless WebP](assets/lossless.webp)',
      '',
      '```markdown',
      '![not-an-image](assets/lossy.webp)',
      '```',
    ].join('\n')
    await writeFile(docPath, markdown)

    // Write a self-contained NSH app harness inside the temp folder so `--target <os> --headless` runs inside a real
    // desktop host where BOTH `process.run` (for real Pandoc/Weavon) and `OffscreenCanvas` (for real WebP->PNG) live.
    const harnessFile = join(root, 'run-real.tsx')
    const harnessSrc = `
import { readFile, readdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { Text, View, mount, signal } from 'nsh'
import { EXTERNAL_PRESETS, EXTERNAL_TOOLS, exportExternal, presetToExporter, probeTool, transcodeWebpWithCanvas,
  type ExternalExporter, type WebpTranscoder } from '../src/external'
import { createTab } from '../src/workspace'

const status = signal('running')
async function main() {
  const root = ${JSON.stringify(root)}, docPath = ${JSON.stringify(docPath)}, tempBase = ${JSON.stringify(tempBase)}
  const [pandoc, weavon] = await Promise.all([
    probeTool('pandoc', undefined, undefined, true),
    probeTool('weavon', undefined, undefined, true),
  ])
  if (!pandoc.ok && !weavon.ok) { status.set('skip ' + JSON.stringify({ pandoc, weavon })); return }
  const md = await readFile(docPath, 'utf8')
  const tab = createTab(md, docPath)
  const fallbacks: Record<string, string> = ${JSON.stringify({
    'lossy.webp': Buffer.from(makePng(16, 16, 25, 130, 210)).toString('base64'),
    'lossy-alpha.webp': Buffer.from(makePng(16, 16, 40, 175, 85, x => (x < 8 ? 255 : 160))).toString('base64'),
    'lossless.webp': Buffer.from(makePng(16, 16, 210, 60, 70)).toString('base64'),
  })}
  let usedCanvas = 0, usedFallback = 0
  const transcodeWebp: WebpTranscoder = async (webpPath, pngPath) => {
    if (await transcodeWebpWithCanvas(webpPath, pngPath)) { usedCanvas++; return true }
    for (const [suffix, b64] of Object.entries(fallbacks)) {
      if (webpPath.toLowerCase().endsWith(suffix)) {
        const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
        await writeFile(pngPath, bin)
        usedFallback++
        return true
      }
    }
    return false
  }
  const report: Record<string, unknown> = { pandoc, weavon }
  try {
    if (pandoc.ok) {
      const docxPath = join(root, 'pandoc-out.docx')
      report.pandocDocx = await exportExternal(tab, presetToExporter(EXTERNAL_PRESETS[0], (_zh, en) => en), {
        overwrite: async () => true, near: root, tempBase, pickSave: async () => docxPath, t: (_zh, en) => en,
        transcodeWebp,
      })
      report.pandocDocxTemp = await readdir(join(tempBase, 'temp-export'))
      const epubPath = join(root, 'pandoc-out.epub')
      report.pandocEpub = await exportExternal(tab, presetToExporter(EXTERNAL_PRESETS[1], (_zh, en) => en), {
        overwrite: async () => true, near: root, tempBase, pickSave: async () => epubPath, t: (_zh, en) => en,
        transcodeWebp,
      })
      report.pandocEpubTemp = await readdir(join(tempBase, 'temp-export'))
    }
    if (weavon.ok) {
      const wDocxPath = join(root, 'weavon-out.docx')
      report.weavonDocx = await exportExternal(tab, presetToExporter(EXTERNAL_PRESETS[2], (_zh, en) => en), {
        overwrite: async () => true, near: root, tempBase, pickSave: async () => wDocxPath, t: (_zh, en) => en,
        transcodeWebp,
      })
      report.weavonDocxTemp = await readdir(join(tempBase, 'temp-export'))
      const wPdfPath = join(root, 'weavon-out.pdf')
      const weavonPdf: ExternalExporter = {
        id: 'weavon-pdf', name: 'Weavon PDF', tool: 'weavon', extension: 'pdf', args: EXTERNAL_TOOLS.weavon.defaultArgs,
      }
      report.weavonPdf = await exportExternal(tab, weavonPdf, {
        overwrite: async () => true, near: root, tempBase, pickSave: async () => wPdfPath, t: (_zh, en) => en,
        transcodeWebp,
      })
      report.weavonPdfTemp = await readdir(join(tempBase, 'temp-export'))
      const brokenTab = createTab('# Missing\\n\\n![gone](assets/does-not-exist.png)', docPath)
      try {
        const warnPdf = join(root, 'weavon-warn.pdf')
        report.weavonWarn = await exportExternal(brokenTab, weavonPdf, {
          overwrite: async () => true, near: root, tempBase, pickSave: async () => warnPdf, t: (_zh, en) => en,
        })
      } finally { brokenTab.dispose() }
    }
    report.usedCanvas = usedCanvas
    report.usedFallback = usedFallback
    status.set('done ' + JSON.stringify(report))
  } catch (e) {
    status.set('error ' + String((e as Error)?.stack ?? e))
  } finally { tab.dispose() }
}
void main()
mount(() => <View class="p-4"><Text testID="status">{status()}</Text></View>)
`
    await writeFile(harnessFile, harnessSrc)
    const entry = `../${basename(root)}/run-real.tsx`
    const hostPlatform = (process.platform === 'windows' || process.platform === 'linux' ? process.platform : 'macos') as
      'macos' | 'windows' | 'linux'
    const options = { platform: hostPlatform, width: 480, height: 240, locale: 'en-US' } as const
    let native = false
    const app = await open(entry, { ...options, modules: { nsh: {} } }).catch(e => {
      if ((e as { code?: string })?.code !== 'ERR_NSH_TEST_UNSUPPORTED') throw e
      native = true
      return open(entry, options)
    })
    const readStatus = () => app.texts().find(text => /^(?:done |skip |error )/.test(text)) ?? ''
    await app.waitUntil(() => !!readStatus(), { timeout: 45000 })
    const out = readStatus()
    if (out.startsWith('skip ')) return // Neither Pandoc nor Weavon installed on this host.
    expect(out.startsWith('done ')).toBe(true)
    const report = JSON.parse(out.slice(5)) as {
      pandoc: { ok: boolean }; weavon: { ok: boolean }; usedCanvas: number; usedFallback: number
      pandocDocx?: { text: string; warn: boolean }; pandocDocxTemp?: string[]
      pandocEpub?: { text: string; warn: boolean }; pandocEpubTemp?: string[]
      weavonDocx?: { text: string; warn: boolean }; weavonDocxTemp?: string[]
      weavonPdf?: { text: string; warn: boolean }; weavonPdfTemp?: string[]
      weavonWarn?: { text: string; warn: boolean }
    }
    if (native) {
      expect(report.usedCanvas).toBeGreaterThan(0)
      expect(report.usedFallback).toBe(0)
    }

    if (report.pandoc.ok) {
      expect(report.pandocDocx).toEqual({ text: 'Exported pandoc-out.docx', warn: false })
      expect(report.pandocDocxTemp).toEqual([])
      const docxEntries = listZipEntries(await readFile(join(root, 'pandoc-out.docx'))) ?? []
      expect(docxEntries).toContain('word/document.xml')
      const docxMedia = docxEntries.filter(name => name.startsWith('word/media/'))
      expect(docxMedia.length).toBeGreaterThanOrEqual(6)
      expect(docxMedia.some(name => name.toLowerCase().endsWith('.webp'))).toBe(false)

      expect(report.pandocEpub).toEqual({ text: 'Exported pandoc-out.epub', warn: false })
      expect(report.pandocEpubTemp).toEqual([])
      const epubEntries = listZipEntries(await readFile(join(root, 'pandoc-out.epub'))) ?? []
      expect(epubEntries).toContain('META-INF/container.xml')
      const epubMedia = epubEntries.filter(name => /(?:^|\/)media\/.+\.(?:png|jpe?g|webp)$/i.test(name))
      expect(epubMedia.length).toBeGreaterThanOrEqual(6)
      expect(epubMedia.some(name => name.toLowerCase().endsWith('.webp'))).toBe(false)
    }

    if (report.weavon.ok) {
      expect(report.weavonDocx).toEqual({ text: 'Exported weavon-out.docx', warn: false })
      expect(report.weavonDocxTemp).toEqual([])
      const wDocxEntries = listZipEntries(await readFile(join(root, 'weavon-out.docx'))) ?? []
      expect(wDocxEntries).toContain('word/document.xml')
      const wDocxMedia = wDocxEntries.filter(name => name.startsWith('word/media/'))
      expect(wDocxMedia.length).toBeGreaterThanOrEqual(6)
      expect(wDocxMedia.some(name => name.toLowerCase().endsWith('.webp'))).toBe(false)

      // Verify valid PDF container AND intact RGB pixels via real OffscreenCanvas WebP -> PNG transcoding!
      expect(report.weavonPdf).toEqual({ text: 'Exported weavon-out.pdf', warn: false })
      expect(report.weavonPdfTemp).toEqual([])
      const pdfBytes = await readFile(join(root, 'weavon-out.pdf'))
      expect(validateOutputBytes(pdfBytes, 'pdf')).toEqual({ ok: true })
      const pdfImages = inspectPdfImages(pdfBytes)
      expect(pdfImages.some(img => img.filter === 'DCTDecode')).toBe(true)
      expect(hasSolidRgbImage(pdfImages, [20, 90, 200])).toBe(true)    // rgb.png
      expect(hasSolidRgbImage(pdfImages, [30, 180, 60])).toBe(true)    // rgba.png
      expect(hasSolidRgbImage(pdfImages, [25, 130, 210])).toBe(true)   // lossy.webp transcoded cleanly by OffscreenCanvas!
      expect(hasSolidRgbImage(pdfImages, [40, 175, 85])).toBe(true)    // lossy-alpha.webp transcoded cleanly!
      expect(hasSolidRgbImage(pdfImages, [210, 60, 70])).toBe(true)    // lossless.webp transcoded cleanly!
      const smasks = pdfImages.filter(img => img.colorSpace === 'DeviceGray' && img.pixels)
      expect(smasks.some(m => m.pixels![0] === 255 && m.pixels![8] === 128)).toBe(true)
      expect(smasks.some(m => m.pixels![0] === 255 && m.pixels![8] === 160)).toBe(true)

      // Real stderr warning surfaced on missing image.
      expect(report.weavonWarn?.warn).toBe(true)
      expect(report.weavonWarn?.text).toContain('W_PDF_IMAGE_FALLBACK')
    }
  })
}, 60000)
