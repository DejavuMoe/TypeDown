import { Application, Window } from 'nsh/desktop'
// Brings the main window to the front when the OS asks the app to show itself (macOS Dock reopen or second launch).
export const showWindow = () => Window.get('main')?.focus()
export const watchReopen = () => Application.on('reopen', () => { showWindow() })
