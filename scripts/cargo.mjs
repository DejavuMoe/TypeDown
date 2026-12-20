// Development only. While `nsh package` builds the Windows runner it runs cargo through $CARGO, and this passes
// every call on to cargo. The runner's own build leaves out NSH's code highlighting (syntect) and math, which
// TypeDown does itself in TypeScript; what else NSH asks for (pictures from the web, WebP) stays.
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const args = process.argv.slice(2), at = args.indexOf('--features'), left = ['highlight', 'math']
if (args[0] === 'build' && args.includes('nsh-app--windows-app') && at > 0) {
  const asked = args[at + 1].split(','), kept = asked.filter(feature => !left.includes(feature))
  const dropped = asked.filter(feature => left.includes(feature))
  args[at + 1] = kept.join(',')
  writeFileSync(new URL('../.tools/cargo-runner.txt', import.meta.url), kept.join(','))
  console.error(`Windows runner keeps ${kept.join(',')} and leaves out ${dropped.join(',')}`)
}
const env = { ...process.env }
delete env.CARGO
const result = spawnSync('cargo', args, { stdio: 'inherit', env })
if (result.error) console.error(result.error.message)
process.exit(result.error ? 1 : result.status ?? 1)
