import { effect } from 'nsh'
import { expect, test } from 'nsh/test'
import project from '../nsh.json'
import { configure, prefs } from '../src/commands'
import { RELEASES, SITE, createUpdates, parseReleaseNotes, type RestartVerdict, type UpdatePhase } from '../src/updates'
import { box, launch, type App } from './kit'

// A newer TypeDown as NSH's updater reports it. What is signed, fetched and replaced is NSH's, and is tried with a
// packaged app against a feed on this machine; here the updater is stood in for, as it answers nothing in a run
// that is no installed app.
const newer = { version: '9.9.9', notes: '## 9.9.9\n\n- **第一项**：支持 `.docx` 与 `{input}`\n* 第二项\n',
  url: 'https://example.com/a.zip', canInstall: true, shell: false }
type Progress = (p: { received: number; total?: number | null }) => void
// An updater whose download waits to be let through, and counts what was asked of it.
function fake(found: typeof newer | null = newer, options: {
  confirmRestart?: () => RestartVerdict | Promise<RestartVerdict>
  blockLeave?: boolean
} = {}) {
  const calls = { check: [] as unknown[], download: 0, stage: 0, restart: 0, left: 0, discards: [] as boolean[],
    confirm: 0, opened: [] as string[] }
  let pass = () => {}, fail = (_: Error) => {}, progress: Progress = () => {}
  let releaseStage: (() => void) | undefined, releaseRestart: (() => void) | undefined
  const state = { found, offline: false, down: '', stuck: false, holdStage: false, holdRestart: false,
    blockLeave: !!options.blockLeave }
  const api = {
    check: async (opts: { channel?: string }) => { calls.check.push(opts)
      if (state.offline || state.down === (opts.channel ?? 'github')) throw Error('offline')
      return state.found },
    download: (report: Progress, opts: { signal: AbortSignal }) => new Promise<void>((done, refuse) => {
      calls.download++; progress = report; pass = done; fail = refuse
      opts.signal.addEventListener('abort', () => refuse(Object.assign(Error('stopped'), { name: 'AbortError' })))
    }),
    stage: async () => { calls.stage++
      if (state.holdStage) await new Promise<void>(done => { releaseStage = done }) },
    restart: async () => { calls.restart++
      if (state.holdRestart) await new Promise<void>(done => { releaseRestart = done })
      if (state.stuck) throw Error('in use') },
    ...(options.confirmRestart ? { confirmRestart: async () => { calls.confirm++; return options.confirmRestart!() } } : {}),
    leave: async (go: () => unknown, discard = false) => { calls.left++; calls.discards.push(discard)
      if (!state.blockLeave) await go() },
    open: (url: string) => { calls.opened.push(url) },
  }
  return { calls, state, updates: createUpdates(api as never), pass: () => pass(), fail: (e: Error) => fail(e),
    finishStage: () => releaseStage?.(), finishRestart: () => releaseRestart?.(),
    progress: (received: number, total?: number) => progress({ received, total }) }
}
const turn = () => new Promise<void>(done => setTimeout(done, 0))

test('a check asked for says when the app is up to date, and a failed one keeps what was found', async () => {
  configure({ language: 'zh', skippedUpdate: '' }, false)
  const { calls, state, updates } = fake(null)
  expect([updates.phase(), updates.pending(), calls.check.length]).toEqual(['idle', false, 0])
  const first = updates.check()
  expect(updates.phase()).toBe('checking')
  // A second press while one check runs asks nothing more.
  await updates.check(); await first
  expect([updates.phase(), updates.found(), calls.check]).toEqual(['current', null, [{ locale: 'zh-Hans', channel: 'mirror' }]])
  state.found = newer
  await updates.check()
  // The notes lose their heading marks, list marks, bold markers and backticks, and expose structured items.
  expect([updates.phase(), updates.found()?.version, updates.notes(), updates.pending()])
    .toEqual(['found', '9.9.9', '9.9.9\n· 第一项：支持 .docx 与 {input}\n· 第二项', true])
  expect(updates.notes()).not.toContain('`')
  expect(updates.notes()).not.toContain('**')
  expect(updates.noteItems()).toEqual([
    { bullet: false, heading: true, parts: [{ kind: 'text', text: '9.9.9' }] },
    { bullet: true, heading: false, parts: [
      { kind: 'bold', text: '第一项' },
      { kind: 'text', text: '：支持 ' },
      { kind: 'code', text: '.docx' },
      { kind: 'text', text: ' 与 ' },
      { kind: 'code', text: '{input}' },
    ] },
    { bullet: true, heading: false, parts: [{ kind: 'text', text: '第二项' }] },
  ])
  state.offline = true
  await updates.check()
  expect([updates.phase(), updates.found()?.version, updates.problem()])
    .toEqual(['found', '9.9.9', '没能读到版本信息，请稍后再试'])
  configure({ language: 'en' }, false)
  state.offline = false
  await updates.check()
  expect([calls.check.at(-1), updates.problem()]).toEqual([{ locale: 'en', channel: 'mirror' }, ''])
  for (const tag of ['zh-Hant', 'ja', 'ko'] as const) {
    configure({ language: tag }, false)
    await updates.check()
    expect(calls.check.at(-1)).toEqual({ locale: tag, channel: 'mirror' })
  }
  configure({ language: 'system' }, false)
})

test('a check at start is silent: nothing when up to date or offline, and a skipped version is passed over', async () => {
  configure({ skippedUpdate: '' }, false)
  const { state, updates } = fake(null)
  await updates.check(false)
  expect([updates.phase(), updates.problem()]).toEqual(['idle', ''])
  state.offline = true
  await updates.check(false)
  expect([updates.phase(), updates.problem()]).toEqual(['idle', ''])
  state.offline = false; state.found = newer
  await updates.check(false)
  expect(updates.phase()).toBe('found')
  updates.skip()
  expect([updates.phase(), updates.found(), prefs().skippedUpdate, updates.pending()]).toEqual(['idle', null, '9.9.9', false])
  await updates.check(false)
  expect(updates.phase()).toBe('idle')
  // Asked for, it is shown again; and a version after it is offered at start as any other.
  await updates.check()
  expect(updates.phase()).toBe('found')
  updates.skip(); state.found = { ...newer, version: '9.9.10' }
  await updates.check(false)
  expect([updates.phase(), updates.found()?.version]).toEqual(['found', '9.9.10'])
  configure({ skippedUpdate: '' }, false)
})

test('a download shows how far it is, stops when asked, and is staged only once it is whole', async () => {
  configure({ language: 'zh' }, false)
  const { calls, updates, pass, fail, progress } = fake()
  await updates.check()
  const first = updates.install(false)
  expect([updates.phase(), updates.share(), calls.download]).toEqual(['loading', 0, 1])
  progress(25, 100)
  expect(updates.share()).toBe(0.25)
  // A length the server does not say is no fraction, and more than all of it is still all of it.
  progress(30); expect(updates.share()).toBe(0)
  progress(120, 100); expect(updates.share()).toBe(1)
  // Nothing else starts while it comes.
  await updates.install(true); await updates.check(); updates.skip()
  expect([updates.phase(), calls.download, calls.check.length]).toEqual(['loading', 1, 1])
  updates.cancel(); await first
  expect([updates.phase(), updates.problem(), calls.stage]).toEqual(['found', '', 0])
  // One that breaks is tried from the other place, and one that breaks there too says so and leaves the update to be
  // taken again.
  const second = updates.install(false); fail(Error('reset')); await turn()
  expect([updates.phase(), calls.download, calls.check.at(-1)]).toEqual(['loading', 3, { locale: 'zh-Hans' }])
  fail(Error('reset')); await second
  expect([updates.phase(), updates.problem(), calls.stage]).toEqual(['found', '更新没有完成，请再试一次', 0])
  const third = updates.install(false)
  expect(updates.problem()).toBe('')
  pass(); await third
  expect([updates.phase(), calls.stage, calls.restart, calls.left, updates.pending()]).toEqual(['waiting', 1, 0, 0, true])
  // Staged, it is not downloaded again: a restart takes it at once, through the app's own way out.
  await updates.install(false)
  expect([calls.download, calls.restart]).toEqual([4, 0])
  await updates.install(true)
  expect([calls.download, calls.stage, calls.left, calls.restart]).toEqual([4, 1, 1, 1])
})

test('install and restart stages first, and a restart that cannot be made leaves the update to take', async () => {
  configure({ language: 'zh' }, false)
  const { calls, state, updates, pass } = fake()
  await updates.check()
  state.stuck = true
  const going = updates.install(true); await turn(); pass(); await going
  expect([calls.stage, calls.left, calls.restart, updates.phase(), updates.problem()])
    .toEqual([1, 1, 1, 'found', '没能替换应用，请从发布页下载'])
  // Where only the system replaces the app, the page the updates come from opens and nothing is fetched.
  const system = fake({ ...newer, canInstall: false })
  await system.updates.check()
  await system.updates.install(true)
  expect([system.calls.opened, system.calls.download, system.updates.phase()]).toEqual([[SITE], 0, 'found'])
  configure({ updateSource: 'github' }, false)
  await system.updates.install(true)
  expect(system.calls.opened.at(-1)).toBe(RELEASES)
  configure({ language: 'system', updateSource: 'mirror' }, false)
})

test('the place Preferences choose is asked first, and the other only when it cannot be reached', async () => {
  const asked = (calls: { check: unknown[] }) => calls.check.map(o => (o as { channel?: string }).channel ?? 'github')
  configure({ language: 'zh', updateSource: 'github' }, false)
  const own = fake(null)
  await own.updates.check()
  expect([asked(own.calls), own.updates.phase()]).toEqual([['github'], 'current'])
  configure({ updateSource: 'mirror' }, false)
  const { calls, state, updates, fail } = fake()
  state.down = 'mirror'
  await updates.check()
  expect([asked(calls), updates.phase(), updates.problem()]).toEqual([['mirror', 'github'], 'found', ''])
  // The place that did not answer is not tried again for the download.
  const broken = updates.install(false); fail(Error('reset')); await broken
  expect([asked(calls).length, calls.download, updates.phase()]).toEqual([2, 1, 'found'])
  // Another version at the other place is not the one a person took.
  state.down = ''; await updates.check()
  const older = updates.install(false); state.found = { ...newer, version: '9.9.8' }; fail(Error('reset')); await older
  expect([asked(calls).slice(2), calls.download, updates.found()?.version, updates.phase()])
    .toEqual([['mirror', 'github'], 2, '9.9.9', 'found'])
  configure({ language: 'system' }, false)
})

test('the check nobody pressed for keeps to the days chosen', async () => {
  const day = 864e5, now = Date.now(), { calls, state, updates } = fake(null)
  const looks = async (starting: boolean, at = Date.now()) => { const before = calls.check.length
    await updates.look(starting, at); return calls.check.length > before }
  configure({ checkUpdates: false, updateChecked: 0 }, false)
  expect(await looks(true)).toBe(false)
  for (const [updateEvery, days] of [['day', 1], ['week', 7], ['month', 30]] as const) {
    configure({ checkUpdates: true, updateEvery, updateChecked: now - days * day + 1000 }, false)
    expect([await looks(true), await looks(false)]).toEqual([false, false])
    configure({ updateChecked: now - days * day }, false)
    // Once done it is not due again, and a clock set back is no reason to wait.
    expect([await looks(false), await looks(true), await looks(false, now - day)]).toEqual([true, false, true])
  }
  configure({ updateEvery: 'start', updateChecked: now }, false)
  expect([await looks(true), await looks(false)]).toEqual([true, false])
  // One that could not be made does not count as made.
  configure({ updateEvery: 'week', updateChecked: 0 }, false); state.offline = true
  await looks(false)
  expect([prefs().updateChecked, updates.problem()]).toEqual([0, ''])
  configure({ checkUpdates: false, updateEvery: 'week', updateChecked: 0 }, false)
})

test('release notes parser formats bold leads, inline code and links with zero raw backticks', () => {
  const items = parseReleaseNotes([
    '- External export tools: run `weavon` with `-f markdown+mark` for [PDF](https://example.com)',
    '- 外部导出工具：支持 `.docx` 与 ``{input}``',
    '- Plain item with stray `backtick removed',
  ].join('\n'))
  expect(items).toEqual([
    { bullet: true, heading: false, parts: [
      { kind: 'bold', text: 'External export tools' },
      { kind: 'text', text: ': run ' },
      { kind: 'code', text: 'weavon' },
      { kind: 'text', text: ' with ' },
      { kind: 'code', text: '-f markdown+mark' },
      { kind: 'text', text: ' for PDF' },
    ] },
    { bullet: true, heading: false, parts: [
      { kind: 'bold', text: '外部导出工具' },
      { kind: 'text', text: '：支持 ' },
      { kind: 'code', text: '.docx' },
      { kind: 'text', text: ' 与 ' },
      { kind: 'code', text: '{input}' },
    ] },
    { bullet: true, heading: false, parts: [
      { kind: 'text', text: 'Plain item with stray backtick removed' },
    ] },
  ])
  expect(items.every(item => item.parts.every(part => !part.text.includes('`') && !part.text.includes('**')))).toBe(true)
})

// The pages themselves, with `nsh/updater` stood in for in the app.
function feed(found: typeof newer | null = newer) {
  const calls = { check: [] as unknown[], download: 0, stage: 0, restart: 0 }
  const modules = { 'nsh/updater': {
    checkForUpdate: (options: unknown) => { calls.check.push(options); return found },
    downloadUpdate: () => { calls.download++ }, installOnQuit: () => { calls.stage++ },
    installAndRestart: () => { calls.restart++ } } }
  return { calls, modules }
}
const updating = (modules: object, preferences: object = {}) => launch({ platform: 'windows',
  modules: modules as never, storage: { preferences: JSON.stringify(preferences) } })
const stored = (app: App) => JSON.parse(app.storage().preferences ?? '{}')
async function updatesTab(app: App) { await app.press('id:do-settings'); await app.press('id:prefs-updates')
  await app.waitFor('id:update') }

test('nothing is asked of the network until Check for Updates is pressed, and an app up to date says so', async () => {
  const { calls, modules } = feed(null), app = await updating(modules)
  await updatesTab(app)
  expect([calls.check.length, app.shows('id:do-settings-mark'), app.shows('id:update-current'),
    app.shows('id:update-release-notes')]).toEqual([0, false, false, false])
  expect(app.accessibility('id:update-check')?.label).toBe('检查更新')
  await app.press('id:update-check')
  await app.waitFor('id:update-current')
  // The notes are asked for in the resolved BCP 47 language tag of the interface.
  expect(calls.check).toEqual([{ locale: 'zh-Hans', channel: 'mirror' }])
  expect([app.texts().includes('已是最新版本'), app.shows('id:update-version'), app.shows('id:prefs-updates-mark'),
    app.shows('id:update-release-notes')]).toEqual([true, false, false, true])
  // Up-to-date status includes a quiet pure-text Release Notes link opening the current tag (#126).
  expect([app.accessibility('id:update-release-notes')?.role, app.accessibility('id:update-release-notes')?.label])
    .toEqual(['link', '查看发行说明'])
  await app.press('id:update-release-notes')
  await app.waitUntil(() => app.openedUrls().includes(`https://github.com/DejavuMoe/TypeDown/releases/tag/v${project.version}`))
  // About stays info-only, with no updater controls or NSH runtime row (#126).
  await app.press('id:prefs-about')
  await app.waitFor('id:about-version')
  for (const id of ['update', 'update-check', 'check-updates', 'prefs-about-mark', 'about-runtime'])
    expect(app.shows('id:' + id)).toBe(false)
})

test('a newer version shows formatted notes and version progression; installed on quit it waits, and restart takes it', async () => {
  const { calls, modules } = feed(), app = await updating(modules)
  await updatesTab(app)
  await app.press('id:update-check')
  await app.waitFor('id:update-version')
  expect(app.texts()).toContain(`v${project.version} → v9.9.9`)
  expect(app.shows('id:update-notes')).toBe(true)
  expect(app.texts().some(text => text.includes('第一项') && text.includes('.docx') && text.includes('{input}'))).toBe(true)
  expect(app.texts().some(text => text.includes('`') || text.includes('**'))).toBe(false)
  expect(['now', 'later', 'skip', 'open'].map(id => app.shows('id:update-' + id))).toEqual([true, true, true, false])
  expect([app.shows('id:prefs-updates-mark'), app.shows('id:prefs-about-mark'), app.shows('id:update-check')])
    .toEqual([true, false, false])
  await app.press('id:update-later')
  await app.waitFor('id:update-waiting')
  expect([calls.download, calls.stage, calls.restart, app.texts().includes('退出 TypeDown 时安装'),
    app.shows('id:update-now'), app.shows('id:update-skip')]).toEqual([1, 1, 0, true, false, false])
  // The point on Settings stays once the page is left.
  await app.press('id:prefs-back')
  await app.waitFor('id:do-settings-mark')
  await updatesTab(app)
  await app.press('id:update-restart')
  await app.waitUntil(() => calls.restart === 1)
  expect([calls.download, calls.stage]).toEqual([1, 1])
})

test('a version found at start is a point on Settings and Updates, and one skipped is not offered at the next start', async () => {
  const { calls, modules } = feed(), app = await updating(modules, { checkUpdates: true })
  await app.waitFor('id:do-settings-mark')
  expect([calls.check.length, app.shows('id:preferences')]).toEqual([1, false])
  await updatesTab(app)
  expect(app.shows('id:prefs-updates-mark')).toBe(true)
  await app.press('id:update-skip')
  await app.waitFor('id:update-check')
  await app.waitUntil(() => stored(app).skippedUpdate === '9.9.9')
  expect([app.shows('id:update-version'), app.shows('id:prefs-updates-mark')]).toEqual([false, false])
  const again = await updating(modules, { checkUpdates: true, skippedUpdate: '9.9.9' })
  await again.waitUntil(() => calls.check.length === 2)
  await updatesTab(again)
  expect(again.shows('id:do-settings-mark')).toBe(false)
  await again.press('id:update-check')
  await again.waitFor('id:update-version')
})

test('where only the system replaces the app the releases page is offered, and a check that fails says so', async () => {
  const app = await updating(feed({ ...newer, canInstall: false }).modules)
  await updatesTab(app)
  await app.press('id:update-check')
  await app.waitFor('id:update-open')
  expect(['now', 'later', 'skip'].map(id => app.shows('id:update-' + id))).toEqual([false, false, true])
  const broken = await updating({ 'nsh/updater': { checkForUpdate: () => { throw Error('offline') } } })
  await updatesTab(broken)
  await broken.press('id:update-check')
  await broken.waitFor('id:update-problem')
  expect([broken.texts().includes('没能读到版本信息，请稍后再试'), broken.accessibility('id:update-check')?.label])
    .toEqual([true, '检查更新'])
})

test('update settings live in the Updates tab (not General), off until turned on, with how often and from where', async () => {
  const { calls, modules } = feed(), app = await updating(modules)
  await app.press('id:do-settings'); await app.waitFor('id:autosave')
  expect(app.shows('id:check-updates')).toBe(false)
  await app.press('id:prefs-updates'); await app.waitFor('id:check-updates')
  expect([app.accessibility('id:check-updates')?.checked, calls.check.length, app.shows('id:update-every-week')])
    .toEqual(['false', 0, false])
  await app.press('id:check-updates')
  await app.waitUntil(() => stored(app).checkUpdates === true)
  // Turning it on asks nothing now: the next start does. How often shows only while it is on.
  expect([app.accessibility('id:check-updates')?.checked, calls.check.length]).toEqual(['true', 0])
  await app.waitFor('id:update-every-week')
  expect([app.accessibility('id:update-every-week')?.selected, app.accessibility('id:update-source-mirror')?.selected])
    .toEqual([true, true])
  await app.press('id:update-every-day'); await app.press('id:update-source-github')
  await app.waitUntil(() => stored(app).updateSource === 'github')
  expect(stored(app).updateEvery).toBe('day')
  await app.press('id:check-updates')
  await app.waitFor('id:update-every-week', { state: 'gone' })
})

test('downloading an update shows a full-width progress bar and status label without a cancel button in Updates', async () => {
  let finish = () => {}
  const modules = { 'nsh/updater': {
    checkForUpdate: () => newer,
    downloadUpdate: () => new Promise<void>(done => { finish = done }),
    installOnQuit: () => {}, installAndRestart: () => {} } }
  const app = await updating(modules)
  try {
    await updatesTab(app)
    await app.press('id:update-check')
    await app.waitFor('id:update-later')
    await app.press('id:update-later')
    await app.waitFor('id:update-progress')
    expect([app.shows('id:update-cancel'), app.texts().includes('正在下载更新…'), app.texts().includes('0%')])
      .toEqual([false, true, true])
    // The progress bar spans the full row cleanly, aligned flush with the right-aligned percentage.
    const bar = box(app, 'update-progress'), pct = box(app, 'update-percent')
    expect(Math.abs((bar.x + bar.width) - (pct.x + pct.width))).toBeLessThan(1.5)
    finish()
    await app.waitFor('id:update-waiting')
    expect(app.shows('id:update-progress')).toBe(false)
  } finally {
    finish()
  }
})

test('parseReleaseNotes formats emphasis, strike, code, auto-bolded plain leads and over-20-line changelogs', () => {
  const raw = [
    '- **加粗标题**：支持 *斜体*、_下划线斜体_、~~删除线~~、`.docx` 和 [发布页](https://example.com)',
    '- 纯文本条目：自动加粗段首标题且不含原始标记',
    ...Array.from({ length: 24 }, (_, i) => `- Item ${i + 1}: detail`),
  ].join('\n')
  const items = parseReleaseNotes(raw)
  expect(items.length).toBe(26)
  expect(items[0]).toEqual({
    bullet: true, heading: false,
    parts: [
      { kind: 'bold', text: '加粗标题' },
      { kind: 'text', text: '：支持 ' },
      { kind: 'italic', text: '斜体' },
      { kind: 'text', text: '、' },
      { kind: 'italic', text: '下划线斜体' },
      { kind: 'text', text: '、' },
      { kind: 'strike', text: '删除线' },
      { kind: 'text', text: '、' },
      { kind: 'code', text: '.docx' },
      { kind: 'text', text: ' 和 发布页' },
    ],
  })
  expect(items[1]).toEqual({
    bullet: true, heading: false,
    parts: [
      { kind: 'bold', text: '纯文本条目' },
      { kind: 'text', text: '：自动加粗段首标题且不含原始标记' },
    ],
  })
})

test('#126 Updates release notes expand naturally without a nested scroll cap', async () => {
  const longNotes = Array.from({ length: 20 }, (_, i) => `- **改动 ${i + 1}**：更清晰的偏好设置排版与导出卡片体验。`).join('\n')
  const app = await updating(feed({ ...newer, notes: longNotes }).modules)
  await updatesTab(app)
  await app.press('id:update-check')
  await app.waitFor('id:update-notes')
  // Without the old `max-h-[264px]` nested Scroll, a 20-item changelog expands naturally past 264pt inside the outer Scroll.
  expect(box(app, 'update-notes').height).toBeGreaterThan(360)
})

test('#149 install(true) flows loading → restarting without ever entering waiting, and confirms unsaved files upfront', async () => {
  configure({ language: 'zh' }, false)
  let verdict: RestartVerdict = 'cancel'
  const { calls, state, updates, pass, finishStage, finishRestart } = fake(newer, { confirmRestart: () => verdict })
  const seen: UpdatePhase[] = []
  effect(() => { const p = updates.phase(); if (seen.at(-1) !== p) seen.push(p) })
  await updates.check()
  // Cancelling upfront confirmation aborts before starting any download.
  await updates.install(true)
  expect([calls.confirm, calls.download, calls.stage, calls.restart, updates.phase()]).toEqual([1, 0, 0, 0, 'found'])
  // Choosing Discard proceeds through loading → restarting (NEVER 'waiting') and forwards discard=true to leave().
  verdict = 'discard'; state.holdStage = true; state.holdRestart = true
  const going = updates.install(true)
  await turn()
  expect([updates.phase(), calls.confirm, calls.download]).toEqual(['loading', 2, 1])
  pass(); await turn()
  expect([updates.phase(), updates.pending(), calls.stage]).toEqual(['restarting', true, 1])
  // Cannot cancel, skip, re-check, or double-install while restarting.
  updates.cancel(); updates.skip(); await updates.check(); await updates.install(true)
  expect([updates.phase(), calls.download, calls.restart]).toEqual(['restarting', 1, 0])
  finishStage(); await turn()
  expect([updates.phase(), calls.left, calls.discards, calls.restart]).toEqual(['restarting', 1, [true], 1])
  finishRestart(); await going
  expect(seen).not.toContain('waiting')
  expect(seen.slice(-3)).toEqual(['found', 'loading', 'restarting'])
  // If leave() refuses to quit (e.g. composing), phase recovers to 'waiting' rather than hanging in 'restarting'.
  const blocked = fake(newer, { confirmRestart: () => 'ok', blockLeave: true })
  await blocked.updates.check()
  const attempt = blocked.updates.install(true); await turn(); blocked.pass(); await attempt
  expect([blocked.calls.stage, blocked.calls.left, blocked.calls.restart, blocked.updates.phase()])
    .toEqual([1, 1, 0, 'waiting'])
  // Clicking Restart Now from 'waiting' also checks confirmRestart upfront; cancelling stays in 'waiting'.
  let waitVerdict: RestartVerdict = 'cancel'
  const staged = fake(newer, { confirmRestart: () => waitVerdict })
  await staged.updates.check()
  const onQuit = staged.updates.install(false); await turn(); staged.pass(); await onQuit
  expect([staged.calls.confirm, staged.updates.phase()]).toEqual([0, 'waiting'])
  await staged.updates.install(true)
  expect([staged.calls.confirm, staged.calls.restart, staged.updates.phase()]).toEqual([1, 0, 'waiting'])
  waitVerdict = 'ok'
  await staged.updates.install(true)
  expect([staged.calls.confirm, staged.calls.restart, staged.updates.phase()]).toEqual([2, 1, 'restarting'])
  configure({ language: 'system' }, false)
})

test('#149 Install and Restart confirms dirty edits via paper card and never flashes waiting UI', async () => {
  let finishDownload = () => {}, finishRestart = () => {}
  const calls = { download: 0, stage: 0, restart: 0 }
  const modules = { 'nsh/updater': {
    checkForUpdate: () => newer,
    downloadUpdate: () => new Promise<void>(done => { calls.download++; finishDownload = done }),
    installOnQuit: () => { calls.stage++ },
    installAndRestart: () => new Promise<void>(done => { calls.restart++; finishRestart = done }),
  } }
  const app = await updating(modules)
  try {
    // Make the active document dirty before opening Preferences → Updates.
    await app.type('id:rich', 'unsaved update draft')
    await updatesTab(app)
    await app.press('id:update-check')
    await app.waitFor('id:update-now')
    // Clicking Install and Restart prompts upfront via TypeDown's paper confirmation card.
    await app.press('id:update-now')
    await app.waitFor('id:confirm')
    expect([calls.download, app.shows('id:confirm-primary'), app.shows('id:confirm-discard'),
      app.shows('id:confirm-cancel')]).toEqual([0, true, true, true])
    expect(app.texts().some(text => text.includes('自动重启'))).toBe(true)
    // Cancelling aborts before downloading.
    await app.press('id:confirm-cancel')
    await app.waitFor('id:confirm', { state: 'gone' })
    expect([calls.download, app.shows('id:update-now')]).toEqual([0, true])
    // Choosing Discard starts download, then transitions straight to restarting (never showing waiting/restart-now).
    await app.press('id:update-now')
    await app.waitFor('id:confirm')
    await app.press('id:confirm-discard')
    await app.waitFor('id:confirm', { state: 'gone' })
    await app.waitFor('id:update-progress')
    expect(calls.download).toBe(1)
    finishDownload()
    await app.waitFor('id:update-restarting')
    await app.waitUntil(() => calls.restart === 1)
    expect([app.shows('id:update-waiting'), app.shows('id:update-restart'),
      app.texts().includes('正在安装更新并重启…'), calls.stage, calls.restart]).toEqual([false, false, true, 1, 1])
    finishRestart()
  } finally {
    finishDownload(); finishRestart()
  }
}, 25000)
