import { cleanup, mount } from 'nsh'; import { Application, Window } from 'nsh/desktop'
import { chrome, startChrome } from './src/chrome'; import { installCommands, mac } from './src/commands'
import { Shell } from './src/shell'
import { w } from './src/workspace'; import './LICENSE?url'; import './resources/LICENSE-NSH?url'
import './resources/kubai/LICENSE?url'; import './resources/pele/LICENSE?url'
// The window opens once its chrome is known. macOS and Windows 11 keep the system's hidden title bar; an older
// Windows 10 and Linux get a frameless window whose rounded border, buttons and resize edges the shell draws, on the
// paper itself, as no system material shows there.
startChrome().then(() => mount(() => { const started = w.start(), launch = Application.launch()
  const receive = (paths: string[], cwd?: string) => started.then(() => w.receive(paths, cwd)); installCommands(w)
  receive(launch.args, launch.cwd); cleanup(Application.on('secondInstance', e => receive(e.args, e.cwd)))
  cleanup(Application.on('openFiles', e => receive(e.paths)))
  cleanup(Application.on('quitRequest', () => w.quit())); Application.setQuitRequestOptions({ system: true })
  const custom = chrome.custom()
  return <Window id="main" title={w.active().title() + ' – TypeDown'} restoreBounds
    backdrop={chrome.backdrop() ? 'sidebar' : 'none'} frame={custom ? 'none' : 'default'} transparent={custom} shadow
    titleBar={custom ? { style: 'default' } : { style: 'hidden', height: mac ? 40 : 36 }}
    defaultSize={{ width: 1090, height: 750 }} minSize={{ width: 680, height: 460 }} closeOnPress={false}
    onClosePress={() => w.quit()} onModeChange={({ mode }) => chrome.mode.set(mode)}
    onFocusChange={({ focused }) => { if (focused && w.ready()) w.invoke(() => w.checkDisk()) }}>
    <If when={w.ready()}><Shell /></If></Window> }))
