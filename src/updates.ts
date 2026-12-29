import { computed, effect, signal } from 'nsh'
import { checkForUpdate, downloadUpdate, installAndRestart, installOnQuit, type AppUpdate } from 'nsh/updater'
import { activeLocale, configure, prefs, t } from './commands'; import { log } from './log'
import { w } from './workspace'
// A newer TypeDown comes from the project's own releases, or from the mirror of the latest one on its site: the
// two places `nsh.json` names, and the code can name no other. NSH reads the manifest there, takes it only with the
// signature of the key packaged in `nsh.json`, and checks the size and SHA-256 of what it downloads before anything
// is replaced, so either place is trusted no further than the other. The one Preferences choose is asked first, the
// other when it cannot be reached. Nothing is asked of the network until a person presses Check for Updates, or has
// turned the check on; a version skipped is offered again only when asked for.
export const RELEASES = 'https://github.com/DejavuMoe/TypeDown/releases/latest'
export const SITE = 'https://typedown.wz.io/#download'
export type NotePart = { kind: 'text' | 'code' | 'bold' | 'italic' | 'strike'; text: string }
export type NoteItem = { bullet: boolean; heading: boolean; parts: NotePart[] }
type Source = 'mirror' | 'github'
const DAYS = { start: 0, day: 1, week: 7, month: 30 }
const noteInline = new RegExp([
  String.raw`\\([\\\x60*_{}\[\]()#+\-.!~])`,
  String.raw`(\x60+)([^\x60]|[^\x60][\s\S]*?[^\x60])\2(?!\x60)`,
  String.raw`\*\*([^*\n]+)\*\*`,
  String.raw`__([^_\n]+)__`,
  String.raw`~~([^~\n]+)~~`,
  String.raw`(?<![\w*])\*(?=\S)([^*\n]+?)\*(?!\*)`,
  String.raw`(?<![\w_])_(?=\S)([^_\n]+?)_(?!\w)`,
  String.raw`\[([^\]]+)\]\([^)]+\)`,
].join('|'), 'g')
function parseNoteParts(text: string): NotePart[] {
  const parts: NotePart[] = []; let at = 0
  const push = (kind: NotePart['kind'], value: string) => {
    const clean = kind === 'code' ? value : value.replace(/`/g, '')
    if (!clean) return
    const last = parts.at(-1)
    if (kind === 'text' && last?.kind === 'text') last.text += clean
    else parts.push({ kind, text: clean })
  }
  for (const m of text.matchAll(noteInline)) {
    if (m.index > at) push('text', text.slice(at, m.index))
    at = m.index + m[0].length
    if (m[1] != null) push('text', m[1])
    else if (m[2]) push('code', m[3])
    else if (m[4] ?? m[5]) push('bold', m[4] ?? m[5])
    else if (m[6]) push('strike', m[6])
    else if (m[7] ?? m[8]) push('italic', m[7] ?? m[8])
    else if (m[9] != null) push('text', m[9])
  }
  if (at < text.length) push('text', text.slice(at))
  return parts
}
// Structured release notes: headings, bullet items with optional bold lead, emphasis, strike and inline code spans,
// and zero raw backticks or Markdown markers.
export function parseReleaseNotes(raw: string): NoteItem[] {
  return raw.trim().split(/\r?\n/).filter(line => line.trim()).slice(0, 40).map(line => {
    const heading = /^#+\s+/.test(line)
    const bullet = !heading && /^\s*[-*]\s+/.test(line)
    const body = heading ? line.replace(/^#+\s+/, '').trim() : bullet ? line.replace(/^\s*[-*]\s+/, '').trim() : line.trim()
    const parts = parseNoteParts(body)
    if (bullet && !parts.some(part => part.kind === 'bold') && parts[0]?.kind === 'text') {
      const lead = /^([^:：\n]{1,36}?)(：\s*|:\s+)/.exec(parts[0].text)
      if (lead && lead[1].trim() && (parts[0].text.length > lead[0].length || parts.length > 1)) {
        const rest = lead[2] + parts[0].text.slice(lead[0].length)
        parts.splice(0, 1, { kind: 'bold', text: lead[1] }, ...(rest ? [{ kind: 'text' as const, text: rest }] : []))
      }
    }
    return { bullet, heading, parts }
  })
}
// `found` is an update a person may take, `loading` its download, `waiting` one staged to go in on quit,
// and `restarting` an immediate install-and-restart already underway.
export type UpdatePhase = 'idle' | 'checking' | 'current' | 'found' | 'loading' | 'waiting' | 'restarting'
export type RestartVerdict = 'ok' | 'discard' | 'cancel'
type UpdaterApi = {
  check: typeof checkForUpdate
  download: typeof downloadUpdate
  stage: typeof installOnQuit
  restart: typeof installAndRestart
  confirmRestart?: () => RestartVerdict | Promise<RestartVerdict>
  leave: (go: () => unknown, discard?: boolean) => Promise<unknown>
  open: (url: string) => unknown
}
const native: UpdaterApi = { check: checkForUpdate, download: downloadUpdate, stage: installOnQuit, restart: installAndRestart,
  confirmRestart: () => w.confirmUpdateRestart(),
  // The app leaves as it does on quit, its documents and session kept first (or discarded if chosen upfront).
  leave: (go: () => unknown, discard = false): Promise<unknown> => w.quit(go, discard),
  open: (url: string): unknown => w.openLink(url) }
export function createUpdates(api: UpdaterApi = native) {
  const phase = signal<UpdatePhase>('idle'), found = signal<AppUpdate | null>(null), share = signal(0), problem = signal('')
  let stop: AbortController | undefined, spare: Source | undefined, confirming = false
  const ask = (source: Source) => api.check({ locale: activeLocale(), ...source === 'mirror' ? { channel: source } : {} })
  // Structured items for the Updates view, and a clean plain-text form with no raw Markdown markers.
  const noteItems = computed(() => parseReleaseNotes(found()?.notes ?? ''))
  const notes = computed(() => noteItems().map(item =>
    (item.bullet ? '· ' : '') + item.parts.map(part => part.text).join('')).join('\n'))
  // Whether a newer version waits to be looked at: the mark on the way to Preferences.
  effect(() => log('update', phase(), found()?.version ?? ''))
  const pending = computed(() => phase() === 'found' || phase() === 'loading' || phase() === 'waiting' || phase() === 'restarting')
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
  } // Upfront unsaved-file confirmation before restarting into an update.
  async function confirmNow(): Promise<RestartVerdict> {
    if (!api.confirmRestart) return 'ok'
    if (confirming) return 'cancel'
    confirming = true
    try { return await api.confirmRestart() } finally { confirming = false }
  } // The new version starts once this one is gone. A restart that cannot be made leaves the app as it was, with the
  // update still there to take.
  async function restart(discard = false) {
    let ran = false
    await api.leave(async () => {
      ran = true
      try { await api.restart() } catch (e) { console.warn(e); phase.set('found')
        problem.set(t('没能替换应用，请从发布页下载', 'The app could not be replaced. Get it from the releases page')) }
    }, discard)
    if (!ran && phase() === 'restarting') phase.set('waiting')
  }
  async function install(now: boolean) { const update = found(); if (!update) return
    // Where the system keeps the app, only the system replaces it.
    if (!update.canInstall) return api.open(prefs().updateSource === 'github' ? RELEASES : SITE)
    if (phase() === 'waiting') {
      if (!now) return
      const verdict = await confirmNow()
      if (verdict === 'cancel' || phase() !== 'waiting' || found() !== update) return
      problem.set(''); phase.set('restarting')
      await restart(verdict === 'discard')
      return
    }
    if (phase() !== 'found') return
    const verdict = now ? await confirmNow() : 'ok'
    if (verdict === 'cancel' || phase() !== 'found' || found() !== update) return
    const mine = stop = new AbortController(); problem.set(''); share.set(0); phase.set('loading')
    try {
      await fetch(update, mine.signal)
      share.set(1)
      if (now) {
        // Flow directly from download into installing & restarting without flashing the install-on-quit state.
        phase.set('restarting')
        await api.stage()
        await restart(verdict === 'discard')
      } else {
        // Checked and unpacked now, it goes in when the app quits.
        await api.stage(); phase.set('waiting')
      }
    } catch (e) { phase.set('found'); if ((e as Error | null)?.name === 'AbortError') return
      console.warn(e); problem.set(t('更新没有完成，请再试一次', 'The update did not finish. Try again')) }
  } function cancel() { if (phase() === 'loading') stop?.abort() }
  function skip() { const update = found(); if (!update || phase() !== 'found') return
    configure({ skippedUpdate: update.version }); found.set(null); problem.set(''); phase.set('idle')
  } return { phase, found, share, problem, notes, noteItems, pending, check, look, install, cancel, skip }
} export const updates = createUpdates()
