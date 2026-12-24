import { effect } from 'nsh'; import { Application, Tray, Window, type TrayOptions } from 'nsh/desktop'
import process from 'process'
import mark from '../resources/icon.png'; import glyph from '../resources/tray.svg'
import { mac, prefs, t } from './commands'; import { nameOf } from './disk'
import type { Workspace } from './workspace'
// Where Preferences say so, closing the window leaves TypeDown running behind an icon in the system's tray, or in the
// menu bar of a Mac. The icon is there only then. Its menu is the system's own: there is no window to draw one in.
const main = () => Window.get('main')
// The window comes to the front as it was left, from the tray, from the Dock and from another start of TypeDown.
export const showWindow = () => main()?.focus()
const RECENT = 5
// A Mac tints the shape to its menu bar, Windows has the icon of the application itself, and a panel of Linux is sent
// the picture, since no one says whether that panel is light or dark.
const icon = () => mac ? glyph : process.platform === 'linux' ? mark : undefined
export function trayOptions(w: Workspace, show: () => unknown = showWindow): TrayOptions {
  const then = (go: () => unknown) => () => { show(); w.invoke(go) }, recent = w.recent().slice(0, RECENT)
  return { tooltip: 'TypeDown', icon: icon(), onClick: mac ? undefined : () => { show() },
    menu: [{ label: t('打开 TypeDown', 'Open TypeDown'), onSelect: () => { show() } },
      { label: t('新建文稿', 'New Note'), onSelect: then(() => w.newTab()) },
      ...recent.length ? [{ type: 'separator' as const }, { label: t('最近的文稿', 'Recent Documents'), disabled: true },
        ...recent.map(path => ({ label: nameOf(path), onSelect: then(() => w.open(path)) }))] : [],
      { type: 'separator' }, { label: t('退出', 'Quit'), onSelect: () => { w.quit() } }] }
}
export const stays = () => prefs().whenClosed === 'tray'
export function startTray(w: Workspace) {
  effect(() => Tray.set(stays() ? trayOptions(w) : null))
  return Application.on('reopen', () => { showWindow() })
}
// The button that closes the window: it quits, or puts the window away once what is not saved is kept.
export const closeWindow = (w: Workspace) => stays() ? w.invoke(() => w.putAway(() => main()?.hide())) : w.quit()
