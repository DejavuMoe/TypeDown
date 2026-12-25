import { lstat, readFile, readdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { afterEach, expect, test } from 'nsh/test'
import project from '../nsh.json'
import { configure, externalCommandId, friendlyError, loadPreferences, menu, palette, paperMenu, prefs, run,
  type Item } from '../src/commands'
import { removeRecovery } from '../src/disk'
import { EXTERNAL_EXECUTE, EXTERNAL_PRESETS, EXTERNAL_TOOLS, cleanExporters, cleanExtension, clearProbeCache, expandArgs, exportExternal,
  makeExporterId, parseArgs, probeTool, validateExporter, type CommandRun, type ExternalExporter } from '../src/external'
import { createTab, createWorkspace, type Workspace } from '../src/workspace'
import { inFolder } from './kit'

let w: Workspace | undefined
afterEach(async () => {
  for (const tab of w?.tabs() ?? []) {
    tab.dispose()
    await removeRecovery(tab.id)
  }
  clearProbeCache()
  loadPreferences(null)
})

test('nsh.json allows only Pandoc and Weavon executables and their standard macOS paths, with no shell or wildcards', () => {
  expect(project.capabilities.process.execute).toEqual([...EXTERNAL_EXECUTE])
  expect(project.capabilities.process.execute.every(cmd => !/[*?]/.test(cmd) && !/(?:^|\/)(?:sh|bash|zsh|cmd|powershell)$/i.test(cmd)))
    .toBe(true)
})

test('Weavon defaults and presets enable markdown+mark while Pandoc keeps standard arguments', () => {
  expect(EXTERNAL_TOOLS.pandoc.defaultArgs).toBe('{input} -o {output}')
  expect(EXTERNAL_TOOLS.weavon.defaultArgs).toBe('-f markdown+mark {input} -t pdf -o {output}')
  const byId = Object.fromEntries(EXTERNAL_PRESETS.map(p => [p.id, p.args]))
  expect(byId).toEqual({
    'pandoc-docx': '{input} -o {output}',
    'pandoc-epub': '{input} -o {output}',
    'weavon-pdf': '-f markdown+mark {input} -t pdf -o {output}',
    'weavon-docx': '-f markdown+mark {input} -t docx -o {output}',
  })
  expect(validateExporter({ name: 'Weavon PDF', tool: 'weavon', extension: 'pdf', args: EXTERNAL_TOOLS.weavon.defaultArgs })).toBe('')
  expect(expandArgs(EXTERNAL_TOOLS.weavon.defaultArgs, { input: '/tmp/a.md', output: '/tmp/a.pdf', title: 'a', dir: '/tmp' }))
    .toEqual(['-f', 'markdown+mark', '/tmp/a.md', '-t', 'pdf', '-o', '/tmp/a.pdf'])
})

test('argument templates split without a shell and expand placeholders in a single safe pass', () => {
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

test('external export writes a snapshot, stages atomically, cleans temp files and never edits the document', () =>
  inFolder({ 'notes/plan.md': '# 计划\n\n原始正文' }, async root => {
    const file = join(root, 'notes', 'plan.md'), out = join(root, 'notes', 'plan.docx'), tempBase = join(root, 'data')
    const tab = createTab('# 计划\n\n未保存改动', file)
    tab.dirty.set(true)
    const exporter: ExternalExporter = { id: 'p1', name: 'Word (DOCX)', tool: 'pandoc', extension: 'docx',
      args: '{input} --metadata title={title} -o {output}' }
    const calls: { command: string; args: string[]; cwd?: string; inputText?: string }[] = [], busy: string[] = []
    const runner: CommandRun = async (command, args, options) => {
      if (args[0] === '--version') return { code: 0, stdout: 'pandoc 3.6.2\n', stderr: '' }
      const inputText = await readFile(args[0], 'utf8')
      calls.push({ command, args, cwd: options?.cwd, inputText })
      const outputAt = args[args.indexOf('-o') + 1]
      await writeFile(outputAt, 'DOCX:' + inputText)
      return { code: 0, stdout: '', stderr: '' }
    }
    const result = await exportExternal(tab, exporter, {
      overwrite: async () => true, near: join(root, 'notes'), tempBase, busy: s => busy.push(s),
      pickSave: async () => out, t: (zh, _en) => zh,
    }, runner)
    expect(result).toEqual({ text: '已导出 plan.docx', warn: false })
    expect(busy).toEqual(['正在用 Pandoc 导出 Word (DOCX)…'])
    expect(await readFile(out, 'utf8')).toBe('DOCX:# 计划\n\n未保存改动')
    // Snapshot was exported; original file on disk and tab dirty state stayed untouched.
    expect([await readFile(file, 'utf8'), tab.dirty(), tab.snapshot()]).toEqual(['# 计划\n\n原始正文', true, '# 计划\n\n未保存改动'])
    expect(calls[0].cwd).toBe(join(root, 'notes'))
    expect(calls[0].args.slice(1, 3)).toEqual(['--metadata', 'title=plan'])
    // Both temporary input and staging files were removed.
    expect(await readdir(join(tempBase, 'temp-export'))).toEqual([])
    expect((await readdir(join(root, 'notes'))).filter(name => name.startsWith('.typedown-'))).toEqual([])
    tab.dispose()
  }))

test('external export guards missing tools, overwrite cancellation, tool errors and concurrent conflicts', () =>
  inFolder({ 'existing.pdf': 'keep me' }, async root => {
    const out = join(root, 'existing.pdf'), tempBase = join(root, 'data')
    const tab = createTab('# Draft'), exporter: ExternalExporter = { id: 'w1', name: 'Weavon PDF', tool: 'weavon',
      extension: 'pdf', args: '{input} -t pdf -o {output}' }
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
      if (args[0] === '--version') return { code: 0, stdout: 'weavon 0.4.0', stderr: '' }
      ran++; return { code: 2, stdout: '', stderr: 'bad template option\ndetails' }
    }
    expect(await exportExternal(tab, exporter, {
      overwrite: async () => false, tempBase, pickSave: async () => out, t: (_zh, en) => en,
    }, failing)).toBeUndefined()
    expect(ran).toBe(0)

    // Tool failure surfaces stderr summary, preserves existing target, and cleans temp files.
    await expect(exportExternal(tab, exporter, {
      overwrite: async () => true, tempBase, pickSave: async () => out, t: (_zh, en) => en,
    }, failing)).rejects.toThrow('Weavon export failed: bad template option')
    expect(await readFile(out, 'utf8')).toBe('keep me')
    expect(await readdir(join(tempBase, 'temp-export'))).toEqual([])

    // Exit 0 without creating the output file fails clearly.
    const noop: CommandRun = async (_cmd, args) => ({ code: 0, stdout: args[0] === '--version' ? 'weavon 0.4.0' : '', stderr: '' })
    await expect(exportExternal(tab, exporter, {
      overwrite: async () => true, tempBase, pickSave: async () => join(root, 'none.pdf'), t: (_zh, en) => en,
    }, noop)).rejects.toThrow(/did not create the output file/)
    expect(await lstat(join(root, 'none.pdf')).then(() => true, () => false)).toBe(false)

    // Target changed externally while converter ran: refuses to overwrite with ERR_CONFLICT.
    const racing: CommandRun = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: 'weavon 0.4.0', stderr: '' }
      await writeFile(out, 'external edit!')
      await writeFile(args[args.indexOf('-o') + 1], 'new pdf')
      return { code: 0, stdout: '', stderr: '' }
    }
    await expect(exportExternal(tab, exporter, {
      overwrite: async () => true, tempBase, pickSave: async () => out, t: (_zh, en) => en,
    }, racing)).rejects.toMatchObject({ code: 'ERR_CONFLICT' })
    expect(await readFile(out, 'utf8')).toBe('external edit!')
    expect((await readdir(root)).filter(name => name.startsWith('.typedown-'))).toEqual([])
    tab.dispose()
  }))

test('configured external exporters appear in the File menu and Command Palette and rest when no document is open', async () => {
  w = createWorkspace()
  const p = EXTERNAL_PRESETS[0], exporter: ExternalExporter = { id: p.id, name: p.nameEn, tool: p.tool,
    extension: p.extension, args: p.args }
  configure({ language: 'en', exporters: [exporter] }, false)
  const fileRows = (paperMenu(w, 'file').filter(Boolean) as NonNullable<Item>[]).map(item => item.id)
  const textAt = fileRows.indexOf('exportText')
  expect(fileRows[textAt + 1]).toBe(externalCommandId(exporter.id))
  const sysRows = menu(w, 'file') as { label?: string; disabled?: boolean }[]
  const sysItem = sysRows.find(item => item.label === 'Export Word (DOCX)…')
  expect(sysItem?.disabled).toBe(false)
  const pal = palette(w).find(item => item.id === externalCommandId(exporter.id))
  expect(pal).toMatchObject({ label: 'Export Word (DOCX)…', group: 'File', disabled: false })
  expect(pal?.keywords).toContain('pandoc')
  expect(pal?.keywords).toContain('docx')

  // Reading Mode still allows exporting; closing the last document disables external exports too.
  w.active().fresh.set(false); w.toggleReading()
  expect((paperMenu(w, 'file').find(item => item?.id === externalCommandId(exporter.id)) as NonNullable<Item>).disabled).toBe(false)
  w.toggleReading()
  await w.close()
  expect(w.vacant()).toBe(true)
  expect((paperMenu(w, 'file').find(item => item?.id === externalCommandId(exporter.id)) as NonNullable<Item>).disabled).toBe(true)
  expect(palette(w).find(item => item.id === externalCommandId(exporter.id))?.disabled).toBe(true)
  run(w, externalCommandId(exporter.id))
  expect(w.toast()).toBeUndefined()

  configure({ language: 'zh' }, false)
  expect(friendlyError(Object.assign(Error('timeout'), { code: 'ETIMEDOUT' }))).toBe('外部工具执行超时，请稍后再试')
  configure({ language: 'en' }, false)
  expect(friendlyError(Object.assign(Error('timeout'), { code: 'ETIMEDOUT' }))).toBe('The external tool timed out. Try again shortly')
})
