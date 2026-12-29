import { mkdir, readFile, readdir, stat, writeFile } from 'fs/promises'
import { join } from 'path'
import process from 'process'
import { expect, test } from 'nsh/test'
import { inFolder as ownFolder, launch } from './kit'
import { LOG_DAY_LIMIT, LOG_LINE_LIMIT, log, logError, logInfo, logPath, logWarn, logged, logsDir, named,
  openLogsFolder, redactLog, setLogClockForTest, setLogging } from '../src/log'

const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms))
const inFolder = (body: (root: string) => Promise<void>) => ownFolder(async root => {
  try { await body(root) } finally { setLogClockForTest(); await setLogging(false, root) } })
const flushDisk = async () => { await pause(80); await logged() }
const readLines = async (file: string) => {
  await flushDisk()
  return readFile(file, 'utf8').then(text => text.trimEnd().split('\n'), () => [] as string[])
}

test('#167 logs write to logs/typedown-YYYY-MM-DD.log with structured session header, levels, and zero list noise', () =>
  inFolder(async root => {
    const day1 = new Date(2026, 3, 19, 9, 30, 15, 42)
    setLogClockForTest(() => day1)
    log('command', 'bold'); console.warn('unheard')
    expect([await readLines(logPath(root, day1)), await readdir(root)]).toEqual([[], []])

    await mkdir(logsDir(root), { recursive: true })
    await writeFile(logPath(root, day1), '2026-04-19 08:00:00.000  INFO  earlier\n')
    await setLogging(true, root)
    log('command', 'bold')
    log('list', 'docs'); log('list', 'src') // Low-value list noise is suppressed.
    log('open', named('C:\\Users\\someone\\Notes\\周报.md'), named('/home/someone/notes/'))
    logWarn('fallback', 'using local storage')
    logError('failed', 'ENOSPC')
    const lines = await readLines(logPath(root, day1))
    const bodies = lines.map(line => line.replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}  /, ''))
    expect(bodies[0]).toBe('INFO  earlier')
    expect(bodies[1]).toMatch(
      /^INFO  session  version=\S+ build=\d+ platform=\S+ arch=\S+ locale=\S+ scaleFactor=[\d.]+$/)
    expect(bodies.slice(2)).toEqual([
      'INFO  command  bold',
      'INFO  open  周报.md  notes',
      'WARN  fallback  using local storage',
      'ERROR  failed  ENOSPC',
    ])
    expect(lines.join('\n')).not.toContain('  list  ')
    expect(lines.join('\n')).not.toMatch(/someone|Users|home/)

    console.warn(Error('disk full'), { code: 'ENOSPC' })
    const after = (await readLines(logPath(root, day1))).join('\n')
    expect(after.includes('WARN  warn  Error: disk full') && after.includes('{"code":"ENOSPC"}')).toBe(true)

    await setLogging(false, root)
    logInfo('command', 'italic')
    expect((await readLines(logPath(root, day1))).join('\n')).not.toContain('italic')
  }))

test('#167 daily log rolls over automatically across local midnight', () => inFolder(async root => {
  let current = new Date(2026, 3, 19, 23, 59, 58, 500)
  setLogClockForTest(() => current)
  await setLogging(true, root)
  log('command', 'before-midnight')

  current = new Date(2026, 3, 20, 0, 0, 2, 125)
  log('command', 'after-midnight')
  await flushDisk()

  const files = (await readdir(logsDir(root))).sort()
  expect(files).toEqual(['typedown-2026-04-19.log', 'typedown-2026-04-20.log'])
  const first = await readLines(join(logsDir(root), 'typedown-2026-04-19.log'))
  const second = await readLines(join(logsDir(root), 'typedown-2026-04-20.log'))
  expect(first.some(l => l.includes('INFO  session  version='))).toBe(true)
  expect(first.some(l => l.includes('before-midnight'))).toBe(true)
  expect(first.some(l => l.includes('after-midnight'))).toBe(false)
  expect(second[0]).toMatch(/^2026-04-20 00:00:02\.125  INFO  session  version=/)
  expect(second.some(l => l.includes('after-midnight'))).toBe(true)
}))

test('#167 enforces 2 MiB per-day size cap in UTF-8 bytes while preserving the session header', () => inFolder(async root => {
  setLogClockForTest(() => new Date(2026, 3, 20, 14, 0, 0, 0))
  await setLogging(true, root)
  // 2600 lines × ~1050 UTF-8 bytes (multi-byte CJK) exceeds 2.6 MiB before capping.
  const payload = '诊断日志条目'.repeat(55)
  for (let i = 0; i < 2600; i++) log('entry', String(i).padStart(6, '0'), payload)
  const file = logPath(root, new Date(2026, 3, 20))
  const lines = await readLines(file)
  const diskSize = (await stat(file)).size
  expect(diskSize).toBeLessThanOrEqual(LOG_DAY_LIMIT)
  expect(diskSize).toBeGreaterThan(LOG_DAY_LIMIT - 8192)
  expect(lines[0]).toContain('INFO  session  version=')
  expect(lines.some(l => l.includes('000000'))).toBe(false)
  expect(lines.at(-1)?.includes('002599')).toBe(true)

  log('long', 'y'.repeat(9000))
  expect((await readLines(file)).at(-1)!.length).toBe(LOG_LINE_LIMIT)
}))

test('#167 prunes typedown-*.log files older than 14 days on startup while keeping app.log and recent logs', () =>
  inFolder(async root => {
    const dir = logsDir(root)
    await mkdir(dir, { recursive: true })
    for (const name of [
      'app.log',
      'notes.txt',
      'typedown-2026-03-15.log', // 36 days old -> prune
      'typedown-2026-04-05.log', // 15 days old -> prune
      'typedown-2026-04-06.log', // 14 days old -> keep
      'typedown-2026-04-19.log', // 1 day old -> keep
    ]) await writeFile(join(dir, name), 'log\n')

    setLogClockForTest(() => new Date(2026, 3, 20, 10, 0, 0, 0))
    await setLogging(true, root)
    await flushDisk()

    expect((await readdir(dir)).sort()).toEqual([
      'app.log',
      'notes.txt',
      'typedown-2026-04-06.log',
      'typedown-2026-04-19.log',
      'typedown-2026-04-20.log',
    ])
  }))

test('#167 strictly redacts API credentials, user absolute paths, and document contents', () => inFolder(async root => {
  setLogClockForTest(() => new Date(2026, 3, 20, 12, 0, 0, 0))
  await setLogging(true, root)
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFsaWNlIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
  log('custom http upload non-2xx',
    'Authorization: Bearer super_secret_bearer_999',
    'X-API-Key: my_raw_api_key_value',
    'https://alice:hunter2@img.example.com/upload?token=q_tok_123&X-Amz-Signature=deadbeef99&ok=1',
    '--token cli_secret_tok_456 api_key=kv_secret_789',
    'ghp_1234567890abcdef1234567890abcdef1234 sk-proj-abcdefghijklmnopqrstuvwx123456 AKIAIOSFODNN7EXAMPLE',
    jwt,
    {
      authorization: 'Basic YWRtaW46cGFzc3dvcmQ=',
      apiKey: 'json_secret_key_321',
      source: '# Confidential Diary\nMy private markdown prose.',
      markdown: 'Secret note text',
      content: 'Unpublished draft body',
      code: 'EACCES',
    },
    Error("ENOENT: open 'C:\\Users\\Alice Smith\\My Notes\\PrivateProject\\diary.md'"),
    new RangeError('`C:\\Users\\alice\\Desktop\\.typedown-abc.tmp` write is 16098649 bytes'),
    'at /Users/alice/Documents/SecretVault/note.md and /home/bob/.config/typedown/key.pem and \\\\corp-fs\\finance\\q4\\report.md and file:///Users/alice/Notes/plan.md')

  const joined = (await readLines(logPath(root, new Date(2026, 3, 20)))).join('\n')
  for (const forbidden of [
    'super_secret_bearer_999', 'my_raw_api_key_value', 'alice:hunter2', 'hunter2',
    'q_tok_123', 'deadbeef99', 'cli_secret_tok_456', 'kv_secret_789',
    'ghp_1234567890abcdef', 'sk-proj-abcdefghijklmnop', 'AKIAIOSFODNN7EXAMPLE',
    'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c', 'YWRtaW46cGFzc3dvcmQ=', 'json_secret_key_321',
    'Confidential Diary', 'private markdown prose', 'Secret note text', 'Unpublished draft body',
    'Alice Smith', 'PrivateProject', 'SecretVault', 'Users\\alice', '/Users/alice', '/home/bob', 'corp-fs', 'finance',
  ]) expect(joined).not.toContain(forbidden)

  // Filenames and non-sensitive diagnostics remain intact for debugging.
  for (const kept of [
    'diary.md', '.typedown-abc.tmp', 'note.md', 'report.md', 'plan.md', '"code":"EACCES"', 'ok=1', '[REDACTED]',
  ]) expect(joined).toContain(kept)
  expect(redactLog('plain message without secrets')).toBe('plain message without secrets')
}))

test('#167 Diagnostics UI keeps only Keep a Log toggle and Open Logs Folder button opening ${dataDir}/logs', () =>
  inFolder(async root => {
    const opened: string[] = []
    await openLogsFolder(root, async path => { opened.push(path) })
    expect(opened).toEqual([join(root, 'logs')])

    const uiOpened: string[] = []
    const app = await launch({
      platform: 'windows', height: 900,
      modules: {
        process: { default: { ...process, dataDir: root } },
        'nsh/desktop': { openPath: async (path: string) => { uiOpened.push(path) } },
      },
    })
    await app.press('id:do-settings')
    await app.waitFor('id:log')
    expect(app.accessibility('id:log')?.checked).toBe('false')
    expect(app.shows('id:open-logs')).toBe(true)
    expect(app.shows('id:log-reveal')).toBe(false)
    expect(app.texts().includes('诊断')).toBe(true)
    expect(app.texts().includes('打开日志文件夹')).toBe(true)
    expect(app.texts().includes('只写在这台电脑上，不含文稿内容。')).toBe(false)
    await app.press('id:open-logs')
    await app.waitUntil(() => uiOpened.length === 1)
    expect(uiOpened).toEqual([join(root, 'logs')])
    await app.press('id:log')
    await app.waitUntil(() => JSON.parse(app.storage().preferences ?? '{}').log === true)
    expect(app.accessibility('id:log')?.checked).toBe('true')
  }))
