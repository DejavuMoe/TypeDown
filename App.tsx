import { cleanup, mount } from 'nsh'
import { Application, Window } from 'nsh/desktop'
import { installCommands, mac } from './src/commands'
import { Shell } from './src/shell'
import { w } from './src/workspace'
// Ship notices in the native bundle even when the app is copied on its own.
import './LICENSE?url'
import './resources/LICENSE-NSH?url'
import './resources/kubai/LICENSE?url'

mount(() => {
  const started = w.start(), launch = Application.launch()
  // Files named on the command line, by a second launch or by the system all open once the session is restored.
  const receive = (paths: string[], cwd?: string) => started.then(() => w.receive(paths, cwd))
  installCommands(w)
  receive(launch.args, launch.cwd)
  cleanup(Application.on('secondInstance', e => receive(e.args, e.cwd)))
  cleanup(Application.on('openFiles', e => receive(e.paths)))
  cleanup(Application.on('quitRequest', () => w.quit()))
  Application.setQuitRequestOptions({ system: true })
  return <Window id="main" title={w.active().title() + ' – TypeDown'} restoreBounds backdrop="sidebar"
    titleBar={{ style: 'hidden', height: mac ? 40 : 36 }} defaultSize={{ width: 1090, height: 750 }}
    minSize={{ width: 680, height: 460 }} closeOnPress={false} onClosePress={() => w.quit()}
    onFocusChange={({ focused }) => { if (focused && w.ready()) w.invoke(() => w.checkDisk()) }}>
    <If when={w.ready()}><Shell /></If>
  </Window>
})
