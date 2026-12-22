import { computed, effect, signal } from 'nsh'
import { checkForUpdate, downloadUpdate, installAndRestart, installOnQuit, type AppUpdate } from 'nsh/updater'
import { configure, prefs, t } from './commands'; import { log } from './log'
import { w } from './workspace'
// A newer TypeDown comes from the project's own releases, or from the mirror of the latest one on its site: the
// two places `nsh.json` names, and the code can name no other. NSH reads the manifest there, takes it only with the
// signature of the key packaged in `nsh.json`, and checks the size and SHA-256 of what it downloads before anything
// is replaced, so either place is trusted no further than the other. The one Preferences choose is asked first, the
// other when it cannot be reached. Nothing is asked of the network until a person presses Check for Updates, or has
// turned the check on; a version skipped is offered again only when asked for.
export const RELEASES = 'https://github.com/DejavuMoe/TypeDown/releases/latest'
export const SITE = 'https://typedown.wz.io/#download'
type Source = 'mirror' | 'github'
const DAYS = { start: 0, day: 1, week: 7, month: 30 }
// `found` is an update a person may take, `loading` its download, `waiting` one that goes in as the app quits.
type Phase = 'idle' | 'checking' | 'current' | 'found' | 'loading' | 'waiting'
const native = { check: checkForUpdate, download: downloadUpdate, stage: installOnQuit, restart: installAndRestart,
  // The app leaves as it does on quit, its documents and session kept first.
  leave: (go: () => unknown): Promise<unknown> => w.quit(go), open: (url: string): unknown => w.openLink(url) }
export function createUpdates(api = native) {
  const phase = signal<Phase>('idle'), found = signal<AppUpdate | null>(null), share = signal(0), problem = signal('')
  let stop: AbortController | undefined, spare: Source | undefined
  const ask = (source: Source) => api.check({ locale: t('zh', 'en'), ...source === 'mirror' ? { channel: source } : {} })
  // What the notes say, at most a dozen lines of it, their list marks as the interface writes them.
  const notes = computed(() => (found()?.notes ?? '').trim().split(/\r?\n/).filter(line => line.trim()).slice(0, 12)
    .map(line => line.replace(/^\s*[-*]\s+/, '· ').replace(/^#+\s+/, '')).join('\n'))
  // Whether a newer version waits to be looked at: the mark on the way to Preferences.
  effect(() => log('update', phase(), found()?.version ?? ''))
  const pending = computed(() => phase() === 'found' || phase() === 'loading' || phase() === 'waiting')
  async function check(asked = true) {
    if (phase() !== 'idle' && phase() !== 'current' && phase() !== 'found') return
    const before = found(); problem.set(''); phase.set('checking')
    try { const first = prefs().updateSource, other: Source = first === 'mirror' ? 'github' : 'mirror'; spare = other
      const update = await ask(first).catch(e => { console.warn(first, e); spare = undefined; return ask(other) })
      configure({ updateChecked: Date.now() })
      if (update && (asked || update.version !== prefs().skippedUpdate)) { found.set(update)
        return phase.set('found') }
      found.set(null); phase.set(asked && !update ? 'current' : 'idle')
    } catch (e) { console.warn(e); found.set(before); phase.set(before ? 'found' : 'idle')
      if (asked) problem.set(t('没能读到版本信息，请稍后再试', 'The version could not be read. Try again later'))
    }
  } // The check nobody pressed for: at each start, or once the days Preferences say have gone by, looked at as the
  // app starts and each hour it stays open. A clock set back is no reason to wait.
  function look(starting = false, now = Date.now()) { const p = prefs(), since = now - p.updateChecked
    if (p.checkUpdates && (p.updateEvery === 'start' ? starting : since < 0 || since >= DAYS[p.updateEvery] * 864e5))
      return check(false)
  } // A download that breaks is tried once more from the other place, if that has the same version.
  async function fetch(update: AppUpdate, signal: AbortSignal) {
    const load = () => api.download(({ received, total }) => share.set(total ? Math.min(1, received / total) : 0),
      { signal })
    try { await load() } catch (e) { const other = spare; if (signal.aborted || !other) throw e
      console.warn(e); spare = undefined; share.set(0)
      if ((await ask(other))?.version !== update.version) throw e
      if (signal.aborted) throw Object.assign(Error('stopped'), { name: 'AbortError' })
      await load() }
  } // The new version starts once this one is gone. A restart that cannot be made leaves the app as it was, with the
  // update still there to take.
  const restart = () => api.leave(() => api.restart().catch(e => { console.warn(e); phase.set('found')
    problem.set(t('没能替换应用，请从发布页下载', 'The app could not be replaced. Get it from the releases page')) }))
  async function install(now: boolean) { const update = found(); if (!update) return
    // Where the system keeps the app, only the system replaces it.
    if (!update.canInstall) return api.open(prefs().updateSource === 'github' ? RELEASES : SITE)
    if (phase() === 'waiting') return now ? restart() : undefined
    if (phase() !== 'found') return
    const mine = stop = new AbortController(); problem.set(''); share.set(0); phase.set('loading')
    try {
      await fetch(update, mine.signal)
      // Checked and unpacked now, it goes in when the app quits, whether or not the restart asked for can be made.
      await api.stage(); phase.set('waiting'); if (now) await restart()
    } catch (e) { phase.set('found'); if ((e as Error | null)?.name === 'AbortError') return
      console.warn(e); problem.set(t('更新没有完成，请再试一次', 'The update did not finish. Try again')) }
  } function cancel() { if (phase() === 'loading') stop?.abort() }
  function skip() { const update = found(); if (!update || phase() !== 'found') return
    configure({ skippedUpdate: update.version }); found.set(null); problem.set(''); phase.set('idle')
  } return { phase, found, share, problem, notes, pending, check, look, install, cancel, skip }
} export const updates = createUpdates()
