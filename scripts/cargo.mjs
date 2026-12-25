// Development only. While `nsh package` builds the Windows or macOS runner it runs cargo through $CARGO, and this
// passes every call on to cargo. The runner's own build leaves out NSH's code highlighting (syntect), math and media,
// which TypeDown either does itself in TypeScript or never uses; what else NSH asks for (pictures from the web, WebP)
// stays.
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const args = process.argv.slice(2), left = ['highlight', 'math', 'media']
const pkg = args.find(arg => arg === 'nsh-app--windows-app' || arg === 'nsh-app--macos-app')
const at = args.indexOf('--features'), eq = args.findIndex(arg => arg.startsWith('--features='))
if (args[0] === 'build' && pkg && (at > 0 && at + 1 < args.length || eq > 0)) {
  const raw = eq > 0 ? args[eq].slice('--features='.length) : args[at + 1]
  const asked = raw.split(',').filter(Boolean), kept = asked.filter(feature => !left.includes(feature))
  const dropped = asked.filter(feature => left.includes(feature))
  if (eq > 0) args[eq] = '--features=' + kept.join(','); else args[at + 1] = kept.join(',')
  writeFileSync(new URL('../.tools/cargo-runner.txt', import.meta.url), kept.join(','))
  console.error(`${pkg === 'nsh-app--macos-app' ? 'macOS' : 'Windows'} runner keeps ${kept.join(',')} and leaves out ${dropped.join(',')}`)
}
const env = { ...process.env }
delete env.CARGO
const result = spawnSync('cargo', args, { stdio: 'inherit', env })
if (result.error) console.error(result.error.message)
process.exit(result.error ? 1 : result.status ?? 1)
