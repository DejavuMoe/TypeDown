import { normalize } from 'path'; import process from 'process'
import { appInfo, cleanup, mount } from 'nsh'; import { Scrollbar } from 'nsh/base'
import { Application, Window } from 'nsh/desktop'
import { chrome, startChrome } from './src/chrome'; import { installCommands, mac } from './src/commands'
import { log } from './src/log'; import { Shell } from './src/shell'
import { closeWindow, startTray } from './src/tray'; import { updates } from './src/updates'
import { w } from './src/workspace'; import './LICENSE?url'; import './resources/LICENSE-NSH?url'
import './resources/lucide/LICENSE?url'; import './resources/pele/LICENSE?url'
// The window opens once its chrome is known. macOS and Windows 11 keep the system's hidden title bar; an older
// Windows 10 and Linux get a frameless window whose border, buttons and resize edges the shell draws (transparent
// with rounded corners on Linux; opaque with square corners on Windows 10 so DWM paints its native drop shadow).
// The files, the page and the outline lie on one opaque paper, so the window asks for no system material.
// The scroll bars are a thin line of ink that comes with a scroll and goes soon after: the outline already says
// where the page is, so nothing stands beside the text at rest.
const bar = { class: 'absolute inset-y-0 right-[3px] w-2.5 p-[3px]',
  thumbClass: 'w-full rounded-full bg-foreground/25 hover:bg-foreground/40' }
Scrollbar.setTheme({ mode: 'scrolling', motion: { idle: 900, enter: 120, exit: 160, entrance: 'fade' },
  minThumbLength: 36, vertical: bar, horizontal: { class: 'absolute inset-x-0 bottom-0 h-2.5 p-[3px]',
    thumbClass: 'h-full rounded-full bg-foreground/25' } })
startChrome().then(() => mount(() => { const started = w.start(), launch = Application.launch()
  // On Windows, NSH 0.11.0 leaks `nsh-windows-host` flags (including `--data-dir <dir>`) into `Application.launch().args`
  // and `linking::start` forwards `--data-dir` into `openFiles` when `fileTypes` includes folders.
  const hostValued = new Set(['--dev-server', '--bundle', '--app-id', '--data-dir', '--name', '--icon', '--window-size'])
  const hostBare = new Set(['--trace', '--fps', '--background', '--headless'])
  const appArgs = (args: string[]) => { const out: string[] = []
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--') return [...out, ...args.slice(i + 1)]
      if (hostValued.has(args[i])) { i++; continue }
      if (hostBare.has(args[i])) continue
      out.push(args[i])
    } return out }
  const ownData = (path: string) => !!process.dataDir &&
    (process.platform === 'windows' ? normalize(path).toLowerCase() === normalize(process.dataDir).toLowerCase() :
      normalize(path) === normalize(process.dataDir))
  const receive = (paths: string[], cwd?: string) => started.then(() => w.receive(paths, cwd)); installCommands(w)
  // A newer version is looked for only where Preferences ask for it, and says so with a point on Settings.
  started.then(() => { log('start', `TypeDown ${appInfo().version} (${appInfo().build})`)
    updates.look(true) })
  const hourly = setInterval(() => updates.look(), 3600_000); cleanup(() => clearInterval(hourly))
  // The document in front follows its file while the window is on the screen.
  const files = setInterval(() => { const { visible, minimized } = Window.get('main')?.state() ?? {}
    if (visible && !minimized && w.ready()) w.look() }, 1500); cleanup(() => clearInterval(files))
  receive(appArgs(launch.args), launch.cwd); cleanup(Application.on('secondInstance', e => receive(appArgs(e.args), e.cwd)))
  cleanup(Application.on('openFiles', e => receive(e.paths.filter(p => !ownData(p)))))
  cleanup(startTray(w)); cleanup(Application.on('quitRequest', () => w.quit()))
  Application.setQuitRequestOptions({ system: true })
  const custom = chrome.custom()
  return <Window id="main" title={w.vacant() ? 'TypeDown' : w.active().title() + ' – TypeDown'} restoreBounds
    frame={custom ? 'none' : 'default'} transparent={chrome.transparent()} shadow
    titleBar={custom ? { style: 'default' } : { style: 'hidden', height: mac ? 40 : 36 }}
    defaultSize={{ width: 1090, height: 750 }} minSize={{ width: 680, height: 460 }} closeOnPress={false}
    onClosePress={() => closeWindow(w)} onModeChange={({ mode }) => chrome.mode.set(mode)}
    // Where each document is being read is kept as the window is left, not while one types or scrolls.
    onFocusChange={({ focused }) => { if (w.ready()) focused ? w.invoke(() => w.checkDisk()) : w.remember() }}>
    <If when={w.ready()}><Shell /></If></Window> }))
