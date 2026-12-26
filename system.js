// Which of the builds runs on the computer a browser is on: 'windows', 'macos', 'intel', 'linux', or '' for a phone, a tablet
// and whatever there is no build for, which are sent to the list. `agent` is the browser's user agent, `touch` the
// points its screen feels, and `hints` what Chromium says when asked: a user agent there no longer tells the truth
// about the processor.
export function systemOf(agent, touch = 0, hints = {}) {
  const arm = hints.architecture === 'arm'
  if (hints.mobile || /android|iphone|ipod|ipad|mobile|tablet|silk|kindle|cros|tizen|web0s|smart-?tv|playstation|xbox|nintendo/i.test(agent)) return ''
  // Windows on Arm runs the x64 build.
  if (/windows nt/i.test(agent)) return 'windows'
  // An iPad calls itself a Mac, and no Mac has a touch screen. Only Chromium says when the processor is Intel's:
  // Safari and Firefox say Intel on every Mac, and most are Apple silicon by now.
  if (/macintosh|mac os x/i.test(agent)) return touch > 1 ? '' : hints.architecture === 'x86' ? 'intel' : 'macos'
  if (/linux/i.test(agent)) return !arm && /x86_64|amd64/i.test(agent) ? 'linux' : ''
  return ''
}
