import { computed, effect, signal } from 'nsh'
import { checkForUpdate, downloadUpdate, installAndRestart, installOnQuit, type AppUpdate } from 'nsh/updater'
import { configure, prefs, t } from './commands'; import { log } from './log'
import { w } from './workspace'
// A newer TypeDown comes from the project's own releases: NSH reads the manifest of the latest one, takes it only
// with the signature of the key packaged in `nsh.json`, and checks the archive's size and SHA-256 before anything
// is replaced. Nothing is asked of the network until a person presses Check for Updates, or has turned the check
// at start on; a version skipped is offered again only when asked for.
export const RELEASES = 'https://github.com/DejavuMoe/TypeDown/releases/latest'
// `found` is an update a person may take, `loading` its download, `waiting` one that goes in as the app quits.
type Phase = 'idle' | 'checking' | 'current' | 'found' | 'loading' | 'waiting'
const native = { check: checkForUpdate, download: downloadUpdate, stage: installOnQuit, restart: installAndRestart,
  // The app leaves as it does on quit, its documents and session kept first.
  leave: (go: () => unknown): Promise<unknown> => w.quit(go), open: (url: string): unknown => w.openLink(url) }
export function createUpdates(api = native) {
  const phase = signal<Phase>('idle'), found = signal<AppUpdate | null>(null), share = signal(0), problem = signal('')
  let stop: AbortController | undefined
  // What the notes say, at most a dozen lines of it, their list marks as the interface writes them.
  const notes = computed(() => (found()?.notes ?? '').trim().split(/\r?\n/).filter(line => line.trim()).slice(0, 12)
    .map(line => line.replace(/^\s*[-*]\s+/, '· ').replace(/^#+\s+/, '')).join('\n'))
  // Whether a newer version waits to be looked at: the mark on the way to Preferences.
  effect(() => log('update', phase(), found()?.version ?? ''))
  const pending = computed(() => phase() === 'found' || phase() === 'loading' || phase() === 'waiting')
  async function check(asked = true) {
    if (phase() !== 'idle' && phase() !== 'current' && phase() !== 'found') return
    const before = found(); problem.set(''); phase.set('checking')
    try { const update = await api.check({ locale: t('zh', 'en') })
      if (update && (asked || update.version !== prefs().skippedUpdate)) { found.set(update)
        return phase.set('found') }
      found.set(null); phase.set(asked && !update ? 'current' : 'idle')
    } catch (e) { console.warn(e); found.set(before); phase.set(before ? 'found' : 'idle')
      if (asked) problem.set(t('没能读到版本信息，请稍后再试', 'The version could not be read. Try again later'))
    }
  } // The new version starts once this one is gone. A restart that cannot be made leaves the app as it was, with the
  // update still there to take.
  const restart = () => api.leave(() => api.restart().catch(e => { console.warn(e); phase.set('found')
    problem.set(t('没能替换应用，请从发布页下载', 'The app could not be replaced. Get it from the releases page')) }))
  async function install(now: boolean) { const update = found(); if (!update) return
    // Where the system keeps the app, only the system replaces it.
    if (!update.canInstall) return api.open(RELEASES)
    if (phase() === 'waiting') return now ? restart() : undefined
    if (phase() !== 'found') return
    const mine = stop = new AbortController(); problem.set(''); share.set(0); phase.set('loading')
    try {
      await api.download(({ received, total }) => share.set(total ? Math.min(1, received / total) : 0),
        { signal: mine.signal })
      // Checked and unpacked now, it goes in when the app quits, whether or not the restart asked for can be made.
      await api.stage(); phase.set('waiting'); if (now) await restart()
    } catch (e) { phase.set('found'); if ((e as Error | null)?.name === 'AbortError') return
      console.warn(e); problem.set(t('更新没有完成，请再试一次', 'The update did not finish. Try again')) }
  } function cancel() { if (phase() === 'loading') stop?.abort() }
  function skip() { const update = found(); if (!update || phase() !== 'found') return
    configure({ skippedUpdate: update.version }); found.set(null); problem.set(''); phase.set('idle')
  } return { phase, found, share, problem, notes, pending, check, install, cancel, skip }
} export const updates = createUpdates()
