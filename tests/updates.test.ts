import { expect, open, test } from 'nsh/test'
import { configure, prefs } from '../src/commands'
import { RELEASES, createUpdates } from '../src/updates'

// A newer TypeDown as NSH's updater reports it. What is signed, fetched and replaced is NSH's, and is tried with a
// packaged app against a feed on this machine; here the updater is stood in for, as it answers nothing in a run
// that is no installed app.
const newer = { version: '9.9.9', notes: '## 9.9.9\n\n- 第一项\n* 第二项\n', url: 'https://example.com/a.zip',
  canInstall: true, shell: false }
type Progress = (p: { received: number; total?: number | null }) => void
// An updater whose download waits to be let through, and counts what was asked of it.
function fake(found: typeof newer | null = newer) {
  const calls = { check: [] as unknown[], download: 0, stage: 0, restart: 0, left: 0, opened: [] as string[] }
  let pass = () => {}, fail = (_: Error) => {}, progress: Progress = () => {}
  const state = { found, offline: false, stuck: false }
  const api = {
    check: async (options: unknown) => { calls.check.push(options); if (state.offline) throw Error('offline')
      return state.found },
    download: (report: Progress, options: { signal: AbortSignal }) => new Promise<void>((done, refuse) => {
      calls.download++; progress = report; pass = done; fail = refuse
      options.signal.addEventListener('abort', () => refuse(Object.assign(Error('stopped'), { name: 'AbortError' })))
    }),
    stage: async () => { calls.stage++ },
    restart: async () => { calls.restart++; if (state.stuck) throw Error('in use') },
    leave: async (go: () => unknown) => { calls.left++; await go() },
    open: (url: string) => { calls.opened.push(url) },
  }
  return { calls, state, updates: createUpdates(api as never), pass: () => pass(), fail: (e: Error) => fail(e),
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
  expect([updates.phase(), updates.found(), calls.check]).toEqual(['current', null, [{ locale: 'zh' }]])
  state.found = newer
  await updates.check()
  // The notes lose their heading marks and list marks, which the interface writes its own way.
  expect([updates.phase(), updates.found()?.version, updates.notes(), updates.pending()])
    .toEqual(['found', '9.9.9', '9.9.9\n· 第一项\n· 第二项', true])
  state.offline = true
  await updates.check()
  expect([updates.phase(), updates.found()?.version, updates.problem()])
    .toEqual(['found', '9.9.9', '没能读到版本信息，请稍后再试'])
  configure({ language: 'en' }, false)
  state.offline = false
  await updates.check()
  expect([calls.check.at(-1), updates.problem()]).toEqual([{ locale: 'en' }, ''])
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
  // One that breaks says so and leaves the update to be taken again.
  const second = updates.install(false); fail(Error('reset')); await second
  expect([updates.phase(), updates.problem(), calls.stage]).toEqual(['found', '更新没有完成，请再试一次', 0])
  const third = updates.install(false)
  expect(updates.problem()).toBe('')
  pass(); await third
  expect([updates.phase(), calls.stage, calls.restart, calls.left, updates.pending()]).toEqual(['waiting', 1, 0, 0, true])
  // Staged, it is not downloaded again: a restart takes it at once, through the app's own way out.
  await updates.install(false)
  expect([calls.download, calls.restart]).toEqual([3, 0])
  await updates.install(true)
  expect([calls.download, calls.stage, calls.left, calls.restart]).toEqual([3, 1, 1, 1])
})

test('install and restart stages first, and a restart that cannot be made leaves the update to take', async () => {
  configure({ language: 'zh' }, false)
  const { calls, state, updates, pass } = fake()
  await updates.check()
  state.stuck = true
  const going = updates.install(true); await turn(); pass(); await going
  expect([calls.stage, calls.left, calls.restart, updates.phase(), updates.problem()])
    .toEqual([1, 1, 1, 'found', '没能替换应用，请从发布页下载'])
  // Where only the system replaces the app, the releases page opens and nothing is fetched.
  const system = fake({ ...newer, canInstall: false })
  await system.updates.check()
  await system.updates.install(true)
  expect([system.calls.opened, system.calls.download, system.updates.phase()]).toEqual([[RELEASES], 0, 'found'])
  configure({ language: 'system' }, false)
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
const launch = async (modules: object, preferences: object = {}) => {
  const app = await open('../App.tsx', { platform: 'windows', width: 1090, height: 750, locale: 'zh-CN',
    modules: modules as never, storage: { preferences: JSON.stringify(preferences) } })
  await app.waitFor('id:shell'); return app
}
type App = Awaited<ReturnType<typeof launch>>
const stored = (app: App) => JSON.parse(app.storage().preferences ?? '{}')
async function about(app: App) { await app.press('id:do-settings'); await app.press('id:prefs-about')
  await app.waitFor('id:about-version') }

test('nothing is asked of the network until Check for Updates is pressed, and an app up to date says so', async () => {
  const { calls, modules } = feed(null), app = await launch(modules)
  await about(app)
  expect([calls.check.length, app.shows('id:do-settings-mark'), app.shows('id:update-current')])
    .toEqual([0, false, false])
  expect(app.accessibility('id:update-check')?.label).toBe('检查更新')
  await app.press('id:update-check')
  await app.waitFor('id:update-current')
  // The notes are asked for in the language of the interface.
  expect(calls.check).toEqual([{ locale: 'zh' }])
  expect([app.texts().includes('已是最新版本'), app.shows('id:update-version'), app.shows('id:prefs-about-mark')])
    .toEqual([true, false, false])
})

test('a newer version shows what it brings; installed on quit it waits, and a restart takes it at once', async () => {
  const { calls, modules } = feed(), app = await launch(modules)
  await about(app)
  await app.press('id:update-check')
  await app.waitFor('id:update-version')
  expect(app.texts().filter(text => /9\.9\.9|第/.test(text))).toEqual(['新版本 9.9.9', '9.9.9\n· 第一项\n· 第二项'])
  expect(['now', 'later', 'skip', 'open'].map(id => app.shows('id:update-' + id))).toEqual([true, true, true, false])
  expect([app.shows('id:prefs-about-mark'), app.shows('id:update-check')]).toEqual([true, false])
  await app.press('id:update-later')
  await app.waitFor('id:update-waiting')
  expect([calls.download, calls.stage, calls.restart, app.texts().includes('退出 TypeDown 时安装'),
    app.shows('id:update-now'), app.shows('id:update-skip')]).toEqual([1, 1, 0, true, false, false])
  // The point on Settings stays once the page is left.
  await app.press('id:prefs-back')
  await app.waitFor('id:do-settings-mark')
  await about(app)
  await app.press('id:update-restart')
  await app.waitUntil(() => calls.restart === 1)
  expect([calls.download, calls.stage]).toEqual([1, 1])
})

test('a version found at start is a point on Settings, and one skipped is not offered at the next start', async () => {
  const { calls, modules } = feed(), app = await launch(modules, { checkUpdates: true })
  await app.waitFor('id:do-settings-mark')
  expect([calls.check.length, app.shows('id:preferences')]).toEqual([1, false])
  await about(app)
  await app.press('id:update-skip')
  await app.waitFor('id:update-check')
  await app.waitUntil(() => stored(app).skippedUpdate === '9.9.9')
  expect([app.shows('id:update-version'), app.shows('id:prefs-about-mark')]).toEqual([false, false])
  const again = await launch(modules, { checkUpdates: true, skippedUpdate: '9.9.9' })
  await again.waitUntil(() => calls.check.length === 2)
  await about(again)
  expect(again.shows('id:do-settings-mark')).toBe(false)
  await again.press('id:update-check')
  await again.waitFor('id:update-version')
})

test('where only the system replaces the app the releases page is offered, and a check that fails says so', async () => {
  const app = await launch(feed({ ...newer, canInstall: false }).modules)
  await about(app)
  await app.press('id:update-check')
  await app.waitFor('id:update-open')
  expect(['now', 'later', 'skip'].map(id => app.shows('id:update-' + id))).toEqual([false, false, true])
  const broken = await launch({ 'nsh/updater': { checkForUpdate: () => { throw Error('offline') } } })
  await about(broken)
  await broken.press('id:update-check')
  await broken.waitFor('id:update-problem')
  expect([broken.texts().includes('没能读到版本信息，请稍后再试'), broken.accessibility('id:update-check')?.label])
    .toEqual([true, '检查更新'])
})

test('the check at start is a switch among the network settings, off until turned on', async () => {
  const { calls, modules } = feed(), app = await launch(modules)
  await app.press('id:do-settings'); await app.waitFor('id:check-updates')
  expect([app.accessibility('id:check-updates')?.checked, calls.check.length]).toEqual(['false', 0])
  await app.press('id:check-updates')
  await app.waitUntil(() => stored(app).checkUpdates === true)
  // Turning it on asks nothing now: the next start does.
  expect([app.accessibility('id:check-updates')?.checked, calls.check.length]).toEqual(['true', 0])
})
