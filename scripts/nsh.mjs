// Development only. Keep the CLI and its platform runtime together.
import { deepStrictEqual } from 'node:assert'
import { createHash } from 'node:crypto'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync,
  symlinkSync, writeFileSync } from 'node:fs'
import { availableParallelism, homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'
import release from './nsh-release.json' with { type: 'json' }

const isMain = !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
const target = { darwin: 'macos', win32: 'windows', linux: 'linux' }[process.platform]
const machine = `${target}-${process.arch === 'x64' ? 'x86_64' : process.arch}`
if (isMain && !release.hashes[machine]) throw Error(`Unsupported build host ${machine}`)
const windows = target === 'windows'
const windowsTar = resolve(process.env.SystemRoot || 'C:/Windows', 'System32/tar.exe')
const tar = windows && existsSync(windowsTar) ? windowsTar : 'tar'
// NSH stops a computation whose view went while it ran by unwinding out of it, and carries on: a runner built to
// abort on a panic, as TypeDown's was until 0.1.21, closes the app there (a tree's rows while its folders change).
const runnerFlags = platform => '-C opt-level=z -C panic=unwind -C debuginfo=0 -C strip=symbols' +
  (windows && platform === 'windows' ? ' -C link-arg=/OPT:REF -C link-arg=/OPT:ICF' : '') +
  // The runner names the source files it was built from, which on a Mac of our own lie in someone's home folder.
  (target === 'macos' && !/\s/.test(homedir()) ? ` --remap-path-prefix=${homedir()}=~` : '')
const dir = resolve('.tools/nsh')
// Nix supplies the verified CLI and its runtime together in the read-only store.
const binary = process.env.TYPEDOWN_NSH || resolve(dir, 'nsh/bin', windows ? 'nsh.exe' : 'nsh')
async function install(id, directory) {
  const zip = id.startsWith('windows-')
  const name = `nsh-${id}.${zip ? 'zip' : 'tar.gz'}`
  const cache = resolve('.tools/targets', target, name)
  const file = id === machine && existsSync(cache) ? cache : resolve(directory, name)
  const verified = data => createHash('sha256').update(data).digest('hex') === release.hashes[id]
  mkdirSync(directory, { recursive: true })
  if (!existsSync(file) || !verified(readFileSync(file))) {
    const response = await fetch(`https://github.com/longbridge/nsh/releases/download/v${release.version}/${name}`)
    if (!response.ok) throw Error(`${name} HTTP ${response.status}`)
    const data = await response.bytes()
    if (!verified(data)) throw Error(`Invalid checksum for ${name}`)
    writeFileSync(file, data)
  }
  if (zip) extractZip(file, directory)
  else execFileSync(tar, ['-xf', file, '-C', directory])
}

async function runtime(platform) {
  if (platform === target) return
  if (platform === 'macos') throw Error('Build and sign the macOS application on macOS.')
  const destination = resolve(dir, 'nsh/runtime', platform)
  const id = `${platform}-x86_64`
  const stamp = resolve(destination, '.release')
  if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== release.hashes[id]) {
    // Never unpack a foreign CLI on top of the host toolchain.
    const folder = resolve('.tools/targets', platform)
    await install(id, folder)
    cpSync(resolve(folder, 'nsh/runtime', platform), destination, { recursive: true })
    writeFileSync(stamp, release.hashes[id])
  }
  if (process.env.TYPEDOWN_NSH) process.env.NSH_RUNTIME = resolve(dir, 'nsh/runtime')
  // The target's linker is not executable on the host. Prefer an explicit
  // host linker (for Linux it also needs the target GTK shared libraries).
  if (!process.env.NSH_LLD) {
    const rust = spawnSync('rustc', ['--print', 'target-libdir'], { encoding: 'utf8' })
    if (rust.status === 0) {
      const lld = resolve(rust.stdout.trim(), '../bin', windows ? 'rust-lld.exe' : 'rust-lld')
      if (existsSync(lld)) process.env.NSH_LLD = lld
    }
  }
}
// The CLI a checkout has from before an upgrade gives way to the one this commit names.
const found = () => existsSync(binary) ? execFileSync(binary, ['--version'], { encoding: 'utf8' }).split(/\s+/)[1] : ''
if (isMain) {
  if (!process.env.TYPEDOWN_NSH && found() !== release.version) {
    rmSync(resolve(dir, 'nsh'), { recursive: true, force: true })
    await install(machine, dir)
  }
  if (found() !== release.version) throw Error(`Expected nsh ${release.version}, found ${found()} at ${binary}`)
}

function environment() {
  const env = { ...process.env }
  if (!env.HOME && !env.USERPROFILE) env.HOME = resolve('.tools/home')
  return env
}
function run(...args) {
  const env = environment()
  const packaging = args[0] === 'package' && !args.includes('--help')
  const platform = packaging ? args[2] : undefined
  if (packaging) Object.assign(env, {
    NO_COLOR: '1', RUSTFLAGS: runnerFlags(platform), CARGO_PROFILE_RUNNER_OPT_LEVEL: 'z', CARGO_PROFILE_RUNNER_PANIC: 'unwind',
    CARGO_PROFILE_RUNNER_STRIP: 'symbols', CARGO_PROFILE_RUNNER_CODEGEN_UNITS: '1',
  })
  const archEq = args.find(arg => arg.startsWith('--arch='))
  const arch = archEq ? archEq.slice(7) : args.includes('--arch') ? args[args.indexOf('--arch') + 1] : undefined
  const lean = packaging && (
    windows && platform === 'windows' && !args.some(arg => /^--(?:sign|format)(?:=|$)/.test(arg)) ||
    target === 'macos' && platform === 'macos' && !args.some(arg => /^--format(?:=|$)/.test(arg)))
  const kept = lean && leanRunner(env, platform, arch)
  // With no cargo NSH links the runner from its kit, which linuxStart() adds to, on every machine alike.
  if (packaging && target === 'linux' && args[2] === 'linux') env.CARGO = 'false'
  const result = spawnSync(binary, args, { stdio: packaging ? ['inherit', 'pipe', 'pipe'] : 'inherit', env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
  if (packaging) {
    const log = result.stdout + result.stderr
    if (!/linked the runner without \d+ parts/i.test(log) && /has the prebuilt one|untrimmed|using (?:the )?(?:prebuilt|full) runner/i.test(log)) {
      throw Error('NSH fell back to a generic runtime. Check the target linker before distributing this package.')
    }
    if (lean) {
      const label = platform === 'macos' ? 'macOS' : 'Windows'
      const built = existsSync(resolve('.tools/cargo-runner.txt'))
      if (!built && !kept) throw Error(`NSH did not build the ${label} runner through scripts/cargo.mjs.`)
      const mark = leanMark(platform, arch)
      if (!mark) throw Error(`Built ${label} runner binary was not found for lean verification.`)
      mkdirSync(resolve('.nsh/rust/.built'), { recursive: true })
      writeFileSync(leanStamp(arch), mark)
      console.log(built ? `Built the ${label} runner` : `The ${label} runner is the one built before`)
    }
  }
}

// NSH builds the Windows and macOS runners with code highlighting for Editor, math for RichEditor, and media, which
// TypeDown either does itself in TypeScript or never uses. NSH runs cargo through $CARGO, so its one build of the
// runner leaves them out (scripts/cargo.mjs) and keeps NSH's icon, version resource and manifest.
// NSH takes the runner it built before while nothing that goes into it changes, but it does not know what cargo.mjs
// leaves out. The mark beside its record says that this very runner was built by this very cargo.mjs: without it the
// record goes, and the runner is built again. CI keeps the record, the mark and the runner between its runs.
const leanStamp = arch => resolve('.nsh/rust/.built', arch ? `lean-${arch}.txt` : 'lean.txt')
function runnerBinName(platform) {
  const deps = Object.keys(JSON.parse(readFileSync(resolve('nsh.json'), 'utf8')).dependencies ?? {}).sort()
  return `nsh-app-${deps.join('-')}-${platform}-app`
}
function leanRunners(platform, arch) {
  const bin = runnerBinName(platform)
  if (platform === 'windows') return [[resolve(`target/runner/${bin}.exe`)]]
  const host = process.arch === 'arm64' ? 'arm64' : 'x86_64'
  const arches = arch === 'universal' ? ['arm64', 'x86_64'] : [arch ?? host]
  return arches.map(a => {
    const norm = a === 'aarch64' ? 'arm64' : a
    const triple = norm === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin'
    const paths = [resolve(`target/${triple}/runner/${bin}`)]
    if (norm === host) paths.unshift(resolve(`target/runner/${bin}`))
    return paths
  })
}
function leanMark(platform, arch) {
  const groups = leanRunners(platform, arch), found = []
  for (const paths of groups) {
    const existing = paths.filter(existsSync)
    if (!existing.length) return ''
    found.push(...existing)
  }
  return [resolve('scripts/cargo.mjs'), resolve('ext/typedown-secrets/Cargo.toml'),
    resolve('ext/typedown-secrets/src/lib.rs'), ...found].map(file =>
    createHash('sha256').update(readFileSync(file)).digest('hex')).join('\n')
}
function leanRunner(env, platform, arch) {
  mkdirSync(resolve('.tools'), { recursive: true })
  if (windows) {
    const shim = resolve('.tools/cargo.cmd')
    writeFileSync(shim, `@"${process.execPath}" "${resolve('scripts/cargo.mjs')}" %*\r\n@exit /b %errorlevel%\r\n`)
    env.CARGO = shim
  } else {
    const quoted = path => `'${path.replaceAll("'", "'\\''")}'`, shim = resolve('.tools/cargo-shim')
    writeFileSync(shim, `#!/bin/sh\nexec ${quoted(process.execPath)} ${quoted(resolve('scripts/cargo.mjs'))} "$@"\n`)
    chmodSync(shim, 0o755)
    env.CARGO = shim
  }
  rmSync(resolve('.tools/cargo-runner.txt'), { force: true })
  const stampFile = leanStamp(arch), mark = leanMark(platform, arch)
  const kept = !!mark && existsSync(stampFile) && readFileSync(stampFile, 'utf8') === mark
  if (!kept) {
    const paths = new Set(leanRunners(platform, arch).flat())
    for (const dir of ['.nsh/rust/.built', '.nsh/rust-describe/.built']) {
      for (const stamp of globSync(`${dir}/*${platform}-app*`)) {
        try {
          const data = JSON.parse(readFileSync(stamp, 'utf8'))
          const bin = typeof data.binary === 'string'
            ? data.binary.startsWith('$WORKSPACE')
              ? resolve(dir, '..', data.binary.slice('$WORKSPACE'.length).replace(/^[/\\]+/, ''))
              : resolve(data.binary)
            : ''
          if (bin && !paths.has(bin)) continue
        } catch {}
        rmSync(stamp, { force: true })
      }
    }
  }
  // Earlier runners NSH moved aside, and the offline runner of 0.1.7, stay out of the Cargo cache.
  for (const old of globSync(`target/runner/nsh-app-*-${platform}-app.old*`)) rmSync(old, { force: true })
  rmSync(resolve('target/lean'), { recursive: true, force: true })
  return kept
}

// The Linux runner does three things of its own (scripts/linux-start.c says which and why). NSH links it from
// the objects of its link kit; one more object and the linker's --wrap add them.
// From NSH 0.12.0 on (`longbridge/nsh#7765`), NSH marks optional weak-symbol versions (such as glibc 2.39's
// `pidfd_getpid` and `pidfd_spawnp`) with `VER_FLG_WEAK` in `.gnu.version_r` so older loaders run on glibc 2.35
// while newer systems keep using those functions.
const wrapped = ['gtk_widget_add_controller', 'gsk_gl_renderer_get_type',
  'gsk_vulkan_renderer_get_type', 'readlink'].map(name => `"--wrap=${name}"`), GLIBC = '2.35'
const START = 'typedown: linked with linux-start.c'
function linuxStart() {
  // The store Nix keeps NSH in is read-only: the kit is added to in a copy, which NSH is told to take.
  if (process.env.TYPEDOWN_NSH) {
    const copy = resolve('.tools/runtime')
    if (!existsSync(copy)) {
      cpSync(resolve(binary, '../../runtime'), copy, { recursive: true })
      for (const path of ['.', ...readdirSync(copy, { recursive: true })].map(name => resolve(copy, name)))
        chmodSync(path, statSync(path).mode | 0o200)
    }
    process.env.NSH_RUNTIME = copy
  }
  const kit = resolve(process.env.NSH_RUNTIME || resolve(dir, 'nsh/runtime'), 'linux/nsh-linux-app.link/link.rsp')
  if (!existsSync(kit)) throw Error('NSH has no link kit for the Linux runner.')
  const object = resolve('.tools/linux-start.o'), source = resolve('scripts/linux-start.c')
  const [compiler, ...to] = target === 'linux' ? [process.env.CC || 'cc'] : ['clang', '--target=x86_64-unknown-linux-gnu']
  const built = spawnSync(compiler, [...to, '-c', '-O2', '-fPIC', '-Wall', '-Werror', source, '-o', object], { stdio: 'inherit' })
  if (built.status !== 0) throw built.error ?? Error(`${compiler} did not compile ${source}`)
  const own = /^"(?:--wrap=(?:g[st]k_\w+|readlink)|--defsym=pidfd_\w+=0|.*linux-(?:ime|start)\.o)"$/
  const lines = readFileSync(kit, 'utf8').split('\n').filter(line => line && !own.test(line))
  writeFileSync(kit, [...lines, ...wrapped, `"${object.replaceAll('\\', '/')}"`, ''].join('\n'))
}
// Reads required and weak (`VER_FLG_WEAK`, 0x2) glibc versions from a 64-bit little-endian ELF executable's
// `.gnu.version_r` (`SHT_GNU_VERNEED`), matching `readelf -V` and NSH's `crates/nsh-cli/src/elf.rs`.
export function readElfGlibcVersions(buf) {
  const SHT_GNU_VERNEED = 0x6ffffffe, VER_FLG_WEAK = 0x2
  if (buf.length < 64 || buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46 || buf[4] !== 2 || buf[5] !== 1)
    throw Error('Not a 64-bit little-endian ELF executable.')
  const shoff = Number(buf.readBigUInt64LE(0x28)), shentsize = buf.readUInt16LE(0x3a)
  let shnum = buf.readUInt16LE(0x3c)
  if (shnum === 0 && shoff > 0 && shoff + 0x28 <= buf.length) shnum = Number(buf.readBigUInt64LE(shoff + 0x20))
  if (!shoff || shentsize < 64 || shoff + shnum * shentsize > buf.length)
    throw Error('ELF section header table is out of range.')
  let verneed = -1
  for (let i = 0; i < shnum; i++) {
    const hdr = shoff + i * shentsize
    if (buf.readUInt32LE(hdr + 4) === SHT_GNU_VERNEED) { verneed = hdr; break }
  }
  if (verneed < 0) throw Error('ELF executable has no SHT_GNU_VERNEED (.gnu.version_r) section.')
  const vnOff = Number(buf.readBigUInt64LE(verneed + 0x18)), vnSize = Number(buf.readBigUInt64LE(verneed + 0x20))
  const shLink = buf.readUInt32LE(verneed + 0x28), shInfo = buf.readUInt32LE(verneed + 0x2c)
  if (vnOff + vnSize > buf.length || shLink >= shnum) throw Error('ELF .gnu.version_r metadata is out of range.')
  const strHdr = shoff + shLink * shentsize
  const strOff = Number(buf.readBigUInt64LE(strHdr + 0x18)), strSize = Number(buf.readBigUInt64LE(strHdr + 0x20))
  if (strOff + strSize > buf.length) throw Error('ELF .dynstr section is out of range.')
  const required = [], weak = []
  let lib = vnOff
  for (let i = 0; i < shInfo; i++) {
    if (lib + 16 > vnOff + vnSize) throw Error('ELF Elf64_Verneed entry is truncated.')
    const cnt = buf.readUInt16LE(lib + 2), aux = buf.readUInt32LE(lib + 8), next = buf.readUInt32LE(lib + 12)
    let at = lib + aux
    for (let j = 0; j < cnt; j++) {
      if (at + 16 > vnOff + vnSize) throw Error('ELF Elf64_Vernaux entry is truncated.')
      const flags = buf.readUInt16LE(at + 4), nameOff = buf.readUInt32LE(at + 8), auxNext = buf.readUInt32LE(at + 12)
      const start = strOff + nameOff, end = buf.indexOf(0, start)
      if (start >= strOff + strSize || end < 0 || end > strOff + strSize) throw Error('ELF version string is out of range.')
      const name = buf.subarray(start, end).toString('latin1')
      const parsed = name === 'GLIBC_ABI_DT_RELR'
        ? [2, 36]
        : /^GLIBC_(\d+)\.(\d+)$/.exec(name)?.slice(1).map(Number)
      if (parsed) {
        const [major, minor] = parsed
        const entry = { major, minor, code: major * 1000 + minor, label: `${major}.${minor}` }
        ;(flags & VER_FLG_WEAK ? weak : required).push(entry)
      }
      if (!auxNext) break
      at += auxNext
    }
    if (!next) break
    lib += next
  }
  return { required, weak }
}
function verifyLinux(strictGlibc = true) {
  const runner = readFileSync(resolve('dist/linux/TypeDown/TypeDown'))
  if (!runner.includes(START)) throw Error('The Linux runner was linked without scripts/linux-start.c.')
  const { required, weak } = readElfGlibcVersions(runner)
  const newest = required.length ? Math.max(...required.map(v => v.code)) : 0
  const label = `${Math.floor(newest / 1000)}.${newest % 1000}`
  const weakNewer = [...new Set(weak.filter(v => v.code > newest).sort((a, b) => a.code - b.code).map(v => v.label))]
  const weakNote = weakNewer.length ? ` (weak: ${weakNewer.join(', ')})` : ''
  if (!strictGlibc) {
    console.log(`TypeDown: linked with scripts/linux-start.c (glibc ${label}${weakNote}, portable ${GLIBC} check skipped)`)
    return
  }
  const [major, minor] = GLIBC.split('.').map(Number)
  if (newest !== major * 1000 + minor)
    throw Error(`TypeDown requires glibc ${label}${weakNote}, and its Debian package asks for ${GLIBC}`)
  console.log(`TypeDown: linked with scripts/linux-start.c, for glibc ${GLIBC} and later${weakNote}`)
}

// The AppImage, one file to run on any Linux: NSH lays the package out for it and calls appimagetool, which on its own
// would fetch whatever start-up code is newest. Both are of one release here and checked, and AppRun is ours. The files
// are the ones of the archive, which stays what an installed TypeDown updates from, and beside them is the GTK of the
// Debian or Ubuntu that packages, for the systems without one (scripts/appimage-gtk.sh). A system of another kind
// packages an AppImage that needs GTK 4.14 where it runs, and is no good for a release.
// AppImage managers and AppImageUpdate read where new versions are from the image itself, and download only what
// changed by the `.zsync` published beside it, whose name holds the version. Images of 0.1.25 and before look for a
// name with `linux` in it: the same `.zsync` is published under that name too, and leads to the new image.
const APPIMAGE = [
  ['appimagetool', 'https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage',
    'ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0'],
  ['runtime', 'https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64',
    '2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d'],
]
const imageName = version => `TypeDown-${version}-x86_64.AppImage`
const brings = () => spawnSync('dpkg-query', ['--version']).status === 0
const updateInfo = (owner, name) => `gh-releases-zsync|${owner}|${name}|latest|${imageName('*')}.zsync`
async function appImageTool() {
  const folder = resolve('.tools/appimage'), hash = data => createHash('sha256').update(data).digest('hex')
  mkdirSync(folder, { recursive: true })
  for (const [name, url, sum] of APPIMAGE) {
    const file = resolve(folder, name)
    if (!existsSync(file) || hash(readFileSync(file)) !== sum) {
      const response = await fetch(url)
      if (!response.ok) throw Error(`${name} HTTP ${response.status}`)
      const data = await response.bytes()
      if (hash(data) !== sum) throw Error(`Invalid checksum for ${name}`)
      writeFileSync(file, data)
    }
    chmodSync(file, 0o755)
  }
  const { version, id, updater } = JSON.parse(readFileSync('nsh.json', 'utf8')), [owner, name] = updater.github.split('/')
  const home = `https://github.com/${updater.github}`, entry = { Homepage: home, Name: 'TypeDown', Version: version,
    Arch: 'x86_64', UpdateURL: home }
  const keys = Object.entries(entry).map(([key, value]) => `X-AppImage-${key}=${value}\\n`).join('')
  // NSH calls it with --no-appstream, the folder and the file to write. The image is made under the name it is
  // released with, which its .zsync gives as the address, and then moved to where NSH looks for it.
  const tool = resolve(folder, 'tool.sh'), quoted = path => `'${path.replaceAll("'", "'\\''")}'`
  // The folder itself stays as it is, for the Debian package.
  writeFileSync(tool, `#!/bin/sh\nset -e\nroot="$(mktemp -d)"\ntrap 'rm -rf "$root"' EXIT\nfrom="$root/TypeDown.AppDir"\n` +
    `cp -a "$2" "$from"\ninstall -m 755 ${quoted(resolve('scripts/AppRun'))} "$from/AppRun"\n` +
    `sed -i 's|^\\[Desktop Entry\\]$|&\\n${keys.slice(0, -2)}|' "$from/${id}.desktop"\n` +
    (brings() ? `sh ${quoted(resolve('scripts/appimage-gtk.sh'))} "$from"\n` : '') + `cd "$(dirname "$3")"\n` +
    `${quoted(resolve(folder, 'appimagetool'))} "$1" --runtime-file ${quoted(resolve(folder, 'runtime'))} ` +
    '--comp zstd --mksquashfs-opt -Xcompression-level --mksquashfs-opt 22 --mksquashfs-opt -b --mksquashfs-opt 1M ' +
    `-u ${quoted(updateInfo(owner, name))} "$from" ${imageName(version)}\nmv ${imageName(version)} "$(basename "$3")"\n`)
  chmodSync(tool, 0o755)
  process.env.NSH_APPIMAGETOOL = tool
}
// Named as the other files of a release, and unpacked again to see that it holds the package file by file.
function appImage() {
  const { version, updater } = JSON.parse(readFileSync('nsh.json', 'utf8')), cwd = resolve('dist/linux')
  const image = resolve(cwd, imageName(version))
  renameSync(resolve(cwd, 'TypeDown-x86_64.AppImage'), image)
  const told = execFileSync(image, ['--appimage-updateinformation'], { encoding: 'utf8' }).trim()
  if (told !== updateInfo(...updater.github.split('/'))) throw Error(`The AppImage says it updates from ${told}`)
  // The head of a .zsync is lines of text up to an empty one. It has to be of this very image.
  const head = Object.fromEntries(readFileSync(`${image}.zsync`).toString('latin1').split('\n\n')[0].split('\n')
    .map(line => line.split(': ')))
  deepStrictEqual([head.Filename, head.URL, head.Length, head['SHA-1']], [imageName(version), imageName(version),
    String(statSync(image).size), createHash('sha1').update(readFileSync(image)).digest('hex')])
  cpSync(`${image}.zsync`, resolve(cwd, `TypeDown-${version}-linux-x86_64.AppImage.zsync`))
  const check = mkdtempSync(resolve('.tools/verify-appimage-'))
  try {
    execFileSync(image, ['--appimage-extract'], { cwd: check, stdio: 'ignore' })
    const root = resolve(check, 'squashfs-root'), held = resolve(root, 'usr/lib/com.packr2.typedown')
    deepStrictEqual(readFileSync(resolve(root, 'AppRun')), readFileSync(resolve('scripts/AppRun')))
    if (!readFileSync(resolve(root, 'com.packr2.typedown.desktop'), 'utf8').includes(`\nX-AppImage-Version=${version}\n`))
      throw Error('The desktop entry of the AppImage has no version')
    const files = readdirSync(held, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
      .map(entry => resolve(entry.parentPath, entry.name).slice(held.length + 1))
    for (const file of ['TypeDown', 'nsh/capabilities.json', 'nsh/assets/nsh-updater.json'])
      if (!files.includes(file)) throw Error(`The AppImage has no ${file}`)
    for (const file of files) if (!readFileSync(resolve(held, file)).equals(readFileSync(resolve(cwd, 'TypeDown', file))))
      throw Error(`${file} in the AppImage is not the package's`)
    const lib = resolve(root, 'usr/lib')
    if (brings()) for (const file of ['gtk/libgtk-4.so.1', 'glibc/libc.so.6', 'glibc/ld-linux-x86-64.so.2', 'gio/launch',
      'base/libstdc++.so.6/libstdc++.so.6', ...['fcitx5', 'ibus'].map(name => `gtk-4.0/4.0.0/immodules/libim-${name}.so`)])
      if (!existsSync(resolve(lib, file))) throw Error(`The AppImage brings no ${file}`)
    console.log(`AppImage: ${statSync(image).size} bytes, ${files.length} files as in the package, ${
      brings() ? 'with a GTK of its own' : 'for systems with GTK 4.14'}`)
  } finally { rmSync(check, { recursive: true, force: true }) }
}

// The Debian package, built in one pass from `TypeDown.AppDir/usr` laid out for the AppImage. NSH 0.12.0's own
// `--format deb` dropped WebKitGTK and now sets `libgtk-4-1 (>= 4.14), libc6 (>= 2.35)`, but only runs one format
// per invocation, compresses `data.tar.gz` with gzip (TypeDown uses `xz` to stay well under Cloudflare Pages' 25 MiB
// mirror limit), hardcodes `Section: misc`, omits `/usr/share/doc/typedown/copyright`, and names files
// `typedown_<ver>_amd64.deb`. It goes into `/usr`, which only the package manager writes, so an installed copy sends
// its reader to the download page for an update.
function debian() {
  const { version, id, updater } = JSON.parse(readFileSync('nsh.json', 'utf8')), cwd = resolve('dist/linux')
  const root = mkdtempSync(resolve('.tools/deb-')), file = resolve(cwd, `TypeDown-${version}-linux-x86_64.deb`)
  try {
    chmodSync(root, 0o755)
    cpSync(resolve(cwd, 'TypeDown.AppDir/usr'), resolve(root, 'usr'), { recursive: true, verbatimSymlinks: true })
    // The app writes itself an entry of its own as it starts, with the icon it finds beside the program and none
    // otherwise, and that entry goes before the package's: without this the dock shows no icon.
    symlinkSync(`../../share/icons/hicolor/256x256/apps/${id}.png`, resolve(root, `usr/lib/${id}/${id}.png`))
    mkdirSync(resolve(root, 'usr/share/doc/typedown'), { recursive: true })
    cpSync('LICENSE', resolve(root, 'usr/share/doc/typedown/copyright'))
    const files = readdirSync(resolve(root, 'usr'), { recursive: true, withFileTypes: true }).filter(e => e.isFile())
      .map(e => resolve(e.parentPath, e.name))
    const size = files.reduce((sum, name) => sum + Math.ceil(statSync(name).size / 1024), 0)
    const home = `https://github.com/${updater.github}`, owner = updater.github.split('/')[0]
    for (const name of ['.', ...readdirSync(root, { recursive: true })].map(name => resolve(root, name)))
      if (statSync(name).isDirectory() || name === resolve(root, `usr/lib/${id}/TypeDown`)) chmodSync(name, 0o755)
      else chmodSync(name, 0o644)
    mkdirSync(resolve(root, 'DEBIAN'))
    writeFileSync(resolve(root, 'DEBIAN/control'), `Package: typedown\nVersion: ${version}\nArchitecture: amd64\n` +
      `Maintainer: ${owner} <${owner}@users.noreply.github.com>\nInstalled-Size: ${size}\n` +
      `Depends: libgtk-4-1 (>= 4.14), libc6 (>= ${GLIBC})\nSection: editors\nPriority: optional\nHomepage: ${home}\n` +
      'Description: Native Markdown editor\n The page takes shape as you type: formulas, tables and Mermaid diagrams, with\n' +
      ' export to PDF, pictures and HTML. No account and no telemetry.\n')
    execFileSync('dpkg-deb', ['--root-owner-group', '-Zxz', '--build', root, file], { stdio: 'ignore' })
    const check = resolve(root, 'check')
    execFileSync('dpkg-deb', ['--extract', file, check])
    const held = resolve(check, `usr/lib/${id}`), app = resolve(cwd, 'TypeDown')
    const list = readdirSync(held, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
      .map(e => resolve(e.parentPath, e.name).slice(held.length + 1))
    for (const name of ['TypeDown', 'nsh/capabilities.json', 'nsh/assets/nsh-updater.json'])
      if (!list.includes(name)) throw Error(`The Debian package has no ${name}`)
    for (const name of list) if (!readFileSync(resolve(held, name)).equals(readFileSync(resolve(app, name))))
      throw Error(`${name} in the Debian package is not the package's`)
    if (!readFileSync(resolve(held, `${id}.png`)).equals(readFileSync(resolve(app, `${id}.png`))))
      throw Error('The Debian package has no icon beside the program')
    if (!readFileSync(resolve(check, 'usr/bin/TypeDown')).equals(readFileSync(resolve(app, 'TypeDown'))))
      throw Error('The Debian package puts no TypeDown on the PATH')
    console.log(`Debian package: ${statSync(file).size} bytes, ${list.length} files as in the package`)
  } finally { rmSync(root, { recursive: true, force: true }) }
}

// Windows strips `fileTypes` from `nsh/app.json` for BOTH Portable ZIP and Setup (macOS and Linux keep `fileTypes`
// untouched). Leaving `singleInstance: true` in `app.json` preserves cold-launch CLI args, second-instance forwarding,
// and shell verbs via `App.tsx`, while preventing NSH's `linking.rs` from touching `HKCU\Software\Classes` on startup
// (including deleting `Directory\shell\com.packr2.typedown` when `fileTypes` is empty after an in-app auto-update).
// Installed Setup users get associations managed directly by Inno Setup `[Registry]` entries gated on optional `[Tasks]`.
export function stripPortableAppJson(raw) {
  const data = JSON.parse(raw)
  delete data.fileTypes
  return JSON.stringify(data)
}

export function stripWindowsAppJson(appJsonPath = resolve('dist/windows/TypeDown/nsh/app.json')) {
  const stripped = stripPortableAppJson(readFileSync(appJsonPath, 'utf8'))
  writeFileSync(appJsonPath, stripped)
  const check = JSON.parse(readFileSync(appJsonPath, 'utf8'))
  if ('fileTypes' in check) throw Error(`${appJsonPath} must not declare fileTypes on Windows`)
  console.log('Stripped fileTypes from Windows nsh/app.json (zero startup registry writes)')
}

// Patches NSH's generated Inno Setup script (`dist/windows/TypeDown.iss`) to:
// 1. Add default-checked optional `[Tasks]` for Markdown associations (`assocmd`) and folder context menu (`folderctx`).
// 2. Manage Windows associations natively via Inno Setup `[Registry]` entries (`com.packr2.typedown.0`,
//    `OpenWithProgids`, and `Directory\shell\TypeDown` using `"%V"` so NSH's `linking.rs` never touches it on updates).
// 3. Clean legacy `Directory\shell\com.packr2.typedown` (<= 0.2.7) and any unchecked task keys on `ssPostInstall`, and
//    clean TypeDown's custom keys (`com.packr2.typedown.0`, `Directory\shell\TypeDown`, plus any legacy keys not
//    already handled by NSH 0.12.0's `NshForget`) on `usUninstall` AFTER NSH's `NshClose(Exe) ... Abort;` guard and
//    BEFORE the `Run` key early-Exit, strictly guarded to `{app}\TypeDown.exe`.
export function patchWindowsIssContent(issContent) {
  if (issContent.includes('Name: "assocmd"')) return issContent
  const eol = issContent.includes('\r\n') ? '\r\n' : '\n'
  const setupHeader = `[Setup]${eol}`
  if (!issContent.includes(setupHeader)) throw Error('TypeDown.iss does not have [Setup] section')
  let out = issContent.includes('ChangesAssociations=')
    ? issContent
    : issContent.replace(setupHeader, `[Setup]${eol}ChangesAssociations=yes${eol}`)
  const desktopTask = 'Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked'
  if (!out.includes(desktopTask)) throw Error('TypeDown.iss does not have the expected desktopicon [Tasks] entry')
  const extraTasks = [
    desktopTask,
    'Name: "assocmd"; Description: "Associate Markdown files (.md, .markdown, .mdown, .mkd)"; GroupDescription: "File associations:"',
    'Name: "folderctx"; Description: "Add ""Open with TypeDown"" to folder context menu"; GroupDescription: "File associations:"',
  ].join(eol)
  out = out.replace(desktopTask, extraTasks)

  const iconsHeader = '[Icons]'
  if (!out.includes(iconsHeader)) throw Error('TypeDown.iss does not have [Icons] section')
  const registrySection = [
    '[Registry]',
    'Root: HKCU; Subkey: "Software\\Classes\\com.packr2.typedown.0"; ValueType: string; ValueName: ""; ValueData: "Markdown"; Flags: uninsdeletekey; Tasks: assocmd',
    'Root: HKCU; Subkey: "Software\\Classes\\com.packr2.typedown.0\\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\\TypeDown.exe"",0"; Flags: uninsdeletekey; Tasks: assocmd',
    'Root: HKCU; Subkey: "Software\\Classes\\com.packr2.typedown.0\\shell\\open\\command"; ValueType: string; ValueName: ""; ValueData: """{app}\\TypeDown.exe"" ""%1"""; Flags: uninsdeletekey; Tasks: assocmd',
    'Root: HKCU; Subkey: "Software\\Classes\\.md\\OpenWithProgids"; ValueType: string; ValueName: "com.packr2.typedown.0"; ValueData: ""; Flags: uninsdeletevalue; Tasks: assocmd',
    'Root: HKCU; Subkey: "Software\\Classes\\.markdown\\OpenWithProgids"; ValueType: string; ValueName: "com.packr2.typedown.0"; ValueData: ""; Flags: uninsdeletevalue; Tasks: assocmd',
    'Root: HKCU; Subkey: "Software\\Classes\\.mdown\\OpenWithProgids"; ValueType: string; ValueName: "com.packr2.typedown.0"; ValueData: ""; Flags: uninsdeletevalue; Tasks: assocmd',
    'Root: HKCU; Subkey: "Software\\Classes\\.mkd\\OpenWithProgids"; ValueType: string; ValueName: "com.packr2.typedown.0"; ValueData: ""; Flags: uninsdeletevalue; Tasks: assocmd',
    'Root: HKCU; Subkey: "Software\\Classes\\Directory\\shell\\TypeDown"; ValueType: string; ValueName: ""; ValueData: "Open with TypeDown"; Flags: uninsdeletekey; Tasks: folderctx',
    'Root: HKCU; Subkey: "Software\\Classes\\Directory\\shell\\TypeDown"; ValueType: string; ValueName: "Icon"; ValueData: """{app}\\TypeDown.exe"",0"; Flags: uninsdeletevalue; Tasks: folderctx',
    'Root: HKCU; Subkey: "Software\\Classes\\Directory\\shell\\TypeDown\\command"; ValueType: string; ValueName: ""; ValueData: """{app}\\TypeDown.exe"" ""%V"""; Flags: uninsdeletekey; Tasks: folderctx',
    '',
    iconsHeader,
  ].join(eol)
  out = out.replace(iconsHeader, registrySection)

  const uninstallHeader = 'procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);'
  if (!out.includes(uninstallHeader)) throw Error('TypeDown.iss does not have CurUninstallStepChanged')
  const helpers = [
    'function TypeDownMatchesExe(const Command, Exe: String): Boolean;',
    'begin',
    '  Result := (CompareText(NshProgram(Command), Exe) = 0)',
    '    or (CompareText(NshProgram(NshExpand(Command)), Exe) = 0);',
    'end;',
    '',
    'procedure TypeDownCleanProgId(const ProgId, Exe: String);',
    'var',
    '  Command: String;',
    'begin',
    "  if not RegQueryStringValue(HKEY_CURRENT_USER, 'Software\\Classes\\' + ProgId + '\\shell\\open\\command', '', Command) then",
    '    Exit;',
    '  if not TypeDownMatchesExe(Command, Exe) then',
    '    Exit;',
    "  RegDeleteValue(HKEY_CURRENT_USER, 'Software\\Classes\\.md\\OpenWithProgids', ProgId);",
    "  RegDeleteKeyIfEmpty(HKEY_CURRENT_USER, 'Software\\Classes\\.md\\OpenWithProgids');",
    "  RegDeleteKeyIfEmpty(HKEY_CURRENT_USER, 'Software\\Classes\\.md');",
    "  RegDeleteValue(HKEY_CURRENT_USER, 'Software\\Classes\\.markdown\\OpenWithProgids', ProgId);",
    "  RegDeleteKeyIfEmpty(HKEY_CURRENT_USER, 'Software\\Classes\\.markdown\\OpenWithProgids');",
    "  RegDeleteKeyIfEmpty(HKEY_CURRENT_USER, 'Software\\Classes\\.markdown');",
    "  RegDeleteValue(HKEY_CURRENT_USER, 'Software\\Classes\\.mdown\\OpenWithProgids', ProgId);",
    "  RegDeleteKeyIfEmpty(HKEY_CURRENT_USER, 'Software\\Classes\\.mdown\\OpenWithProgids');",
    "  RegDeleteKeyIfEmpty(HKEY_CURRENT_USER, 'Software\\Classes\\.mdown');",
    "  RegDeleteValue(HKEY_CURRENT_USER, 'Software\\Classes\\.mkd\\OpenWithProgids', ProgId);",
    "  RegDeleteKeyIfEmpty(HKEY_CURRENT_USER, 'Software\\Classes\\.mkd\\OpenWithProgids');",
    "  RegDeleteKeyIfEmpty(HKEY_CURRENT_USER, 'Software\\Classes\\.mkd');",
    "  RegDeleteKeyIncludingSubkeys(HKEY_CURRENT_USER, 'Software\\Classes\\' + ProgId);",
    'end;',
    '',
    'procedure TypeDownCleanFolderKey(const VerbKey, Exe: String);',
    'var',
    '  Command: String;',
    'begin',
    "  if not RegQueryStringValue(HKEY_CURRENT_USER, 'Software\\Classes\\Directory\\shell\\' + VerbKey + '\\command', '', Command) then",
    '    Exit;',
    '  if TypeDownMatchesExe(Command, Exe) then',
    "    RegDeleteKeyIncludingSubkeys(HKEY_CURRENT_USER, 'Software\\Classes\\Directory\\shell\\' + VerbKey);",
    'end;',
    '',
    'procedure CurStepChanged(CurStep: TSetupStep);',
    'var',
    '  Exe: String;',
    'begin',
    '  if CurStep <> ssPostInstall then',
    '    Exit;',
    "  Exe := ExpandConstant('{app}\\TypeDown.exe');",
    "  TypeDownCleanFolderKey('com.packr2.typedown', Exe);",
    "  if not WizardIsTaskSelected('assocmd') then",
    '  begin',
    "    TypeDownCleanProgId('com.packr2.typedown.0', Exe);",
    "    TypeDownCleanProgId('com.packr2.typedown.1', Exe);",
    '  end;',
    "  if not WizardIsTaskSelected('folderctx') then",
    "    TypeDownCleanFolderKey('TypeDown', Exe);",
    'end;',
    '',
    uninstallHeader,
  ].join(eol)
  out = out.replace(uninstallHeader, helpers)

  const uninstallIdx = out.indexOf(uninstallHeader)
  const uninstallBody = out.slice(uninstallIdx)
  const exeAssign = "  Exe := ExpandConstant('{app}') + '\\TypeDown.exe';"
  const closeLoop = '  while not NshClose(Exe) and NshRuns(Exe) do'
  const abortStmt = '      Abort;'
  const runAnchor = "  if not RegQueryStringValue(HKEY_CURRENT_USER, 'Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'com.packr2.typedown', Command) then"
  const exeIdx = uninstallBody.indexOf(exeAssign)
  const closeIdx = uninstallBody.indexOf(closeLoop)
  const abortIdx = closeIdx >= 0 ? uninstallBody.indexOf(abortStmt, closeIdx) : -1
  const runIdx = uninstallBody.indexOf(runAnchor)
  if (exeIdx < 0 || closeIdx < exeIdx || abortIdx < closeIdx)
    throw Error('TypeDown.iss CurUninstallStepChanged does not have the expected NshClose/Abort guard')
  if (runIdx < abortIdx)
    throw Error('TypeDown.iss CurUninstallStepChanged does not have the expected Run-key check after Abort')

  const cleanupLines = [
    "  TypeDownCleanProgId('com.packr2.typedown.0', Exe);",
    ...(!uninstallBody.includes("NshForget('com.packr2.typedown.1',")
      ? ["  TypeDownCleanProgId('com.packr2.typedown.1', Exe);"] : []),
    "  TypeDownCleanFolderKey('TypeDown', Exe);",
    ...(!uninstallBody.includes("NshForget('Directory\\shell\\com.packr2.typedown',")
      ? ["  TypeDownCleanFolderKey('com.packr2.typedown', Exe);"] : []),
  ]
  const updatedUninstall = uninstallBody.slice(0, runIdx) + cleanupLines.join(eol) + eol + uninstallBody.slice(runIdx)
  return out.slice(0, uninstallIdx) + updatedUninstall
}

export function patchWindowsIss(issPath = resolve('dist/windows/TypeDown.iss')) {
  const patched = patchWindowsIssContent(readFileSync(issPath, 'utf8'))
  writeFileSync(issPath, patched)
  console.log('Patched TypeDown.iss with association tasks, [Registry] entries, and uninstall cleanup')
}

// Cross-platform ZIP extractor: Windows and macOS ship bsdtar (`tar -xf`), whereas Linux ships GNU tar (which
// rejects ZIP archives). On Linux, prefer `unzip -qo`, then `7z`, with a pure-Node fallback for classic stored/deflate
// ZIP archives so `tests/packaging.test.mjs` works in minimal containers too.
export function extractZip(zip, dest) {
  if (target !== 'linux') {
    execFileSync(tar, ['-xf', zip, '-C', dest])
    return
  }
  for (const [cmd, args] of [['unzip', ['-qo', zip, '-d', dest]], ['7z', ['x', '-y', `-o${dest}`, zip]]]) {
    const res = spawnSync(cmd, args, { stdio: 'inherit' })
    if (res.error?.code === 'ENOENT') continue
    if (res.status !== 0) throw res.error ?? Error(`${cmd} failed to extract ${zip}`)
    return
  }
  const buf = readFileSync(zip), root = resolve(dest)
  let eocd = -1
  for (let p = buf.length - 22; p >= Math.max(0, buf.length - 22 - 65535); p--) {
    if (buf.readUInt32LE(p) === 0x06054b50 && p + 22 + buf.readUInt16LE(p + 20) === buf.length) { eocd = p; break }
  }
  if (eocd < 0) throw Error(`Invalid ZIP archive: ${zip}`)
  const cdSize = buf.readUInt32LE(eocd + 12), cdOffset = buf.readUInt32LE(eocd + 16), cdEnd = cdOffset + cdSize
  for (let pos = cdOffset; pos < cdEnd;) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw Error(`Invalid ZIP central directory: ${zip}`)
    const method = buf.readUInt16LE(pos + 10), expectedCrc = buf.readUInt32LE(pos + 16)
    const compSize = buf.readUInt32LE(pos + 20), nameLen = buf.readUInt16LE(pos + 28)
    const extraLen = buf.readUInt16LE(pos + 30), commentLen = buf.readUInt16LE(pos + 32)
    const localOffset = buf.readUInt32LE(pos + 42)
    const rel = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8')
    pos += 46 + nameLen + extraLen + commentLen
    const targetPath = resolve(root, rel)
    if (!targetPath.startsWith(root + '/') && !targetPath.startsWith(root + '\\') && targetPath !== root)
      throw Error(`ZIP entry escapes destination: ${rel}`)
    if (rel.endsWith('/')) { mkdirSync(targetPath, { recursive: true }); continue }
    const lNameLen = buf.readUInt16LE(localOffset + 26), lExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + lNameLen + lExtraLen
    const raw = buf.subarray(dataStart, dataStart + compSize)
    const out = method === 0 ? raw : method === 8 ? inflateRawSync(raw) : (() => { throw Error(`Unsupported ZIP method ${method}`) })()
    if (crc32(out) !== expectedCrc) throw Error(`CRC mismatch for ${rel}`)
    mkdirSync(dirname(targetPath), { recursive: true })
    writeFileSync(targetPath, out)
  }
}

// The portable package is small enough for classic ZIP. Keep timestamps reproducible and ensure `TypeDown/nsh/app.json`
// inside the ZIP declares zero `fileTypes`.
export function buildWindowsZip(cwd = resolve('dist/windows'), zip = resolve(cwd, 'TypeDown.zip')) {
  const body = [], directory = []
  const appJsonRel = 'TypeDown/nsh/app.json'
  const sourceAppJson = readFileSync(resolve(cwd, appJsonRel), 'utf8')
  const portableAppJson = Buffer.from(stripPortableAppJson(sourceAppJson), 'utf8')
  const files = readdirSync(resolve(cwd, 'TypeDown'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(e => resolve(e.parentPath, e.name).slice(cwd.length + 1).replaceAll('\\', '/')).sort()
  const u16 = n => Buffer.from([n, n >> 8])
  const u32 = n => Buffer.concat([u16(n), u16(n >>> 16)])
  let offset = 0
  for (const path of files) {
    const data = path === appJsonRel ? portableAppJson : readFileSync(resolve(cwd, path)), name = Buffer.from(path)
    const packed = deflateRawSync(data, { level: 9 })
    const header = Buffer.concat([u16(20), u16(0x800), u16(8), u16(0), u16(33), u32(crc32(data)),
      u32(packed.length), u32(data.length), u16(name.length), u16(0)])
    body.push(u32(0x04034b50), header, name, packed)
    directory.push(u32(0x02014b50), u16(20), header, Buffer.alloc(10), u32(offset), name)
    offset += 30 + name.length + packed.length
  }
  const index = Buffer.concat(directory), count = u16(files.length)
  writeFileSync(zip, Buffer.concat([...body, index, u32(0x06054b50), u32(0), count, count, u32(index.length), u32(offset), u16(0)]))
  mkdirSync(resolve('.tools'), { recursive: true })
  const check = mkdtempSync(resolve('.tools/verify-zip-'))
  try {
    const stage = resolve(check, 'stage'), unpack = resolve(check, 'unpack')
    mkdirSync(stage, { recursive: true }); mkdirSync(unpack, { recursive: true })
    cpSync(resolve(cwd, 'TypeDown'), resolve(stage, 'TypeDown'), { recursive: true })
    writeFileSync(resolve(stage, appJsonRel), portableAppJson)
    // 7-Zip can optimize Deflate blocks across multiple passes. Node remains the no-install path.
    const archive = resolve(check, 'portable.zip')
    const packed = spawnSync('7z', ['a', '-tzip', '-mm=Deflate', '-mx=9', '-mpass=15', '-mfb=258',
      '-mtc=off', '-mtm=off', '-mta=off', archive, ...files], { cwd: stage, windowsHide: true })
    if (packed.status === 0 && readFileSync(archive).length < readFileSync(zip).length) {
      cpSync(archive, zip)
      console.log('Applied multipass level-9 Deflate')
    }
    extractZip(zip, unpack)
    const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')
    for (const file of files) deepStrictEqual(digest(resolve(unpack, file)), digest(resolve(stage, file)))
    const packedMeta = JSON.parse(readFileSync(resolve(unpack, appJsonRel), 'utf8'))
    if ('fileTypes' in packedMeta) throw Error('Portable ZIP TypeDown/nsh/app.json must not declare fileTypes')
    console.log(`Verified ${files.length} portable ZIP members by SHA-256 (zero fileTypes)`)
  } finally { rmSync(check, { recursive: true, force: true }) }
}
const zipWindows = () => buildWindowsZip()

function stripWindows() {
  const cwd = resolve('dist/windows')
  const exe = resolve(cwd, 'TypeDown/TypeDown.exe')
  function hasSymbols() {
    const data = readFileSync(exe), pe = data.readUInt32LE(0x3c)
    return data.readUInt32LE(pe + 12) !== 0 || data.readUInt32LE(pe + 16) !== 0
  }
  if (!hasSymbols()) return
  const rust = spawnSync('rustc', ['--print', 'target-libdir'], { encoding: 'utf8' })
  const tools = ['llvm-strip', 'strip']
  if (!rust.status && rust.stdout) tools.push(resolve(rust.stdout.trim(), '../bin/llvm-strip' + (windows ? '.exe' : '')))
  for (const tool of tools) {
    const result = spawnSync(tool, ['--strip-all', exe], { encoding: 'utf8' })
    if (result.error?.code === 'ENOENT') continue
    if (result.status !== 0) throw result.error ?? Error(result.stderr)
    if (hasSymbols()) throw Error(`${tool} left COFF symbols in TypeDown.exe`)
    return
  }
  console.warn('COFF symbols remain. Install llvm-strip to trim the Windows package.')
}

// Where the site keeps the latest release's files: scripts/site.mjs puts them there.
const MIRROR = 'https://typedown.wz.io/download'
export const PROCESS_EXECUTE = [
  'pandoc', 'weavon', '/opt/homebrew/bin/pandoc', '/usr/local/bin/pandoc',
  '/opt/homebrew/bin/weavon', '/usr/local/bin/weavon',
  'pail', '/opt/homebrew/bin/pail', '/usr/local/bin/pail',
]
// Check the effective manifest in the finished application, including NSH's
// defaults. A new capability or a change in defaults needs explicit review.
function verifyPackage(platform, folder = platform) {
  const app = platform === 'macos' ? 'TypeDown.app/Contents/Resources' : 'TypeDown'
  const manifest = resolve('dist', folder, app, 'nsh/capabilities.json')
  // Pictures on the web use GET; optional user-configured Custom HTTP image upload uses POST or PUT over HTTP(S).
  // Only web and mail links leave the app.
  deepStrictEqual(JSON.parse(readFileSync(manifest, 'utf8')), {
    network: { hosts: [], http: [{ host: '*', methods: ['GET', 'POST', 'PUT'], schemes: ['http', 'https'] }] },
    process: { execute: [...PROCESS_EXECUTE], exit: false, env: [] },
    fs: { read: ['/', '${dataDir}'], write: ['/', '${dataDir}'] },
    statusBar: false, clipboard: true, picker: true, application: true, homeDir: true,
    openUrl: { schemes: ['http', 'https', 'mailto'] }, windows: { kinds: ['normal', 'dialog'] },
  })
  // Updates come from the project's own releases or their mirror on its site, and only with a manifest this key
  // signed. The app's code cannot name another source, and a fork that ships its own releases changes both here and
  // in nsh.json.
  const { version, build } = JSON.parse(readFileSync('nsh.json', 'utf8'))
  deepStrictEqual(JSON.parse(readFileSync(resolve('dist', folder, app, 'nsh/assets/nsh-updater.json'), 'utf8')), {
    id: 'com.packr2.typedown', version, name: 'TypeDown', github: 'DejavuMoe/TypeDown',
    publicKey: 'ZuVGFtGG9K4oW5zUwuAy9sv3Pue9LCQDX8MSqYmv904=', build,
    channels: { mirror: MIRROR + '/latest.json' },
  })
}
// The archive an installed TypeDown updates from is named by NSH for its version and platform. On Windows it is the
// portable ZIP itself, as packed and verified above, so one file serves a download by hand and an update.
function updateArchive(platform, folder = platform) {
  const { version } = JSON.parse(readFileSync('nsh.json', 'utf8'))
  const found = readdirSync(resolve('dist', folder)).filter(name => name.startsWith(`TypeDown-${version}-${platform}-`) &&
    !/\.(?:AppImage(?:\.zsync)?|deb)$/.test(name))
  if (found.length !== 1) throw Error(`Expected one update archive for ${platform}, found ${found.length}`)
  if (platform === 'windows') cpSync(resolve('dist/windows/TypeDown.zip'), resolve('dist/windows', found[0]))
  console.log(`Update archive: ${found[0]}`)
}
// The signed manifest of a release, from the archives of the three systems (two of macOS) in one folder: `latest.json`, its
// signature and the notes in Chinese, written beside them. The notes are `release/<version>.md` and
// `release/<version>.zh.md`. The key is the file NSH_UPDATER_KEY names, or its contents in that variable, and it
// is written nowhere but a file of its own that is removed again. With a folder of the release before, a patch from
// each of its archives is written too, which an app of that version downloads instead of the whole archive. The
// manifest says where its files are, so the mirror has one of its own, written with its patches to `mirror`.
// Strips inline Markdown markers for updater feeds (`latest.json` / `notes.zh.md`) so older installed clients
// (<= v0.2.1) never print raw `**bold**` or backticks, while v0.2.2+ still auto-bolds `Title：` / `Title: ` leads.
function plainManifestNotes(raw) {
  const inline = new RegExp([
    String.raw`\\([\\\x60*_{}\[\]()#+\-.!~])`,
    String.raw`(\x60+)([^\x60]|[^\x60][\s\S]*?[^\x60])\2(?!\x60)`,
    String.raw`\*\*([^*\n]+)\*\*`,
    String.raw`__([^_\n]+)__`,
    String.raw`~~([^~\n]+)~~`,
    String.raw`(?<![\w*])\*([^*\n]+)\*(?!\*)`,
    String.raw`\[([^\]]+)\]\([^)]+\)`,
  ].join('|'), 'g')
  return raw.split(/\r?\n/).map(line =>
    line.replace(inline, (_, esc, _q, code, b1, b2, strike, em, link) =>
      esc ?? code ?? b1 ?? b2 ?? strike ?? em ?? link ?? '').replace(/`/g, '')
  ).join('\n')
}
function manifest(folder, mirror, previous) {
  const { version } = JSON.parse(readFileSync('nsh.json', 'utf8')), secret = process.env.NSH_UPDATER_KEY?.trim()
  if (!folder || !mirror || !secret)
    throw Error('Usage: NSH_UPDATER_KEY=<key or its file> nsh.mjs manifest <folder> <mirror folder> [<previous folder>]')
  const notes = [`release/${version}.md`, `release/${version}.zh.md`]
  for (const file of notes) if (!existsSync(file) || !readFileSync(file, 'utf8').trim()) throw Error(`Write ${file} first`)
  const extraNotes = [['zh-Hant', '.zh-Hant'], ['ja', '.ja'], ['ko', '.ko']]
    .map(([tag, suffix]) => [tag, `release/${version}${suffix}.md`])
    .filter(([, file]) => existsSync(file) && readFileSync(file, 'utf8').trim())
  const archives = ['macos-aarch64', 'macos-x86_64', 'windows-x86_64', 'linux-x86_64'].map(system => {
    const found = readdirSync(folder).filter(name => name.startsWith(`TypeDown-${version}-${system}.`) &&
      /\.(?:zip|tar\.gz)$/.test(name))
    if (found.length !== 1) throw Error(`Expected one ${system} archive of ${version} in ${folder}, found ${found.length}`)
    return resolve(folder, found[0])
  })
  const before = previous && existsSync(previous) ? readdirSync(previous).filter(name =>
    /^TypeDown-[\d.]+-(?:macos|windows|linux)-\w+\.(?:zip|tar\.gz)$/.test(name)).map(name => resolve(previous, name)) : []
  const held = mkdtempSync(resolve('.tools/manifest-'))
  try {
    const key = existsSync(secret) ? secret : resolve(held, 'update.secret')
    if (key !== secret) writeFileSync(key, secret + '\n', { mode: 0o600 })
    const feedNotes = notes.map((file, i) => {
      const out = resolve(held, i ? 'notes.zh.md' : 'notes.md')
      writeFileSync(out, plainManifestNotes(readFileSync(file, 'utf8')))
      return out
    })
    const taggedNotes = [['zh', feedNotes[1]], ...extraNotes.map(([tag, file]) => {
      const out = resolve(held, `notes.${tag}.md`)
      writeFileSync(out, plainManifestNotes(readFileSync(file, 'utf8')))
      return [tag, out]
    })]
    mkdirSync(mirror, { recursive: true })
    for (const [base, out] of [[`https://github.com/DejavuMoe/TypeDown/releases/download/v${version}`, folder],
      [MIRROR, mirror]]) {
      // Not through run(), which ends the process on a failure and would leave the key's file behind.
      const made = spawnSync(binary, ['update-manifest', ...archives, '--notes', feedNotes[0],
        ...taggedNotes.flatMap(([tag, file]) => ['--notes', `${tag}=${file}`]),
        ...before.flatMap(file => ['--previous', file]), '--key', key, '--base-url', base, '-o', out], { stdio: 'inherit' })
      if (made.status !== 0) throw made.error ?? Error('nsh update-manifest failed')
    }
  } finally { rmSync(held, { recursive: true, force: true }) }
  for (const out of [folder, mirror]) for (const name of ['latest.json', 'latest.json.sig', 'notes.zh.md',
    ...extraNotes.map(([tag]) => `notes.${tag}.md`)])
    if (!existsSync(resolve(out, name))) throw Error(`The manifest was written without ${name}`)
}
// macOS decides by the SDK an app was linked with which looks and ways of its own it gives it: the same runner, linked
// on a Mac with a newer Xcode, gets another window on the newest systems. The app says the SDK it was tried with,
// whichever Mac makes it, and a newer one is written here once it was looked at on such a system. The app is signed
// again after that, and its archive names no one's account.
const MAC_SDK = '15.5'
function sameMac(folder, args) {
  const app = `dist/${folder}/TypeDown.app`, file = resolve(app, 'Contents/MacOS/TypeDown'), exe = readFileSync(file)
  const was = setSdk(exe, MAC_SDK), at = args.lastIndexOf('--sign'), identity = at < 0 ? '-' : args[at + 1]
  if (exe.includes(homedir() + '/')) throw Error(`${file} names files in ${homedir()}`)
  writeFileSync(file, exe)
  execFileSync('codesign', ['--force', '--sign', identity,
    ...(identity === '-' ? ['--timestamp=none'] : ['--options', 'runtime', '--timestamp']), app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  const { version } = JSON.parse(readFileSync('nsh.json', 'utf8'))
  const found = readdirSync(resolve('dist', folder)).filter(name =>
    name.startsWith(`TypeDown-${version}-macos-`) && name.endsWith('.tar.gz'))
  if (found.length !== 1) throw Error(`Expected one archive in dist/${folder}, found ${found.length}`)
  execFileSync('/usr/bin/tar', ['--uid', '0', '--gid', '0', '--uname', 'root', '--gname', 'wheel', '-czf', found[0], 'TypeDown.app'],
    { cwd: resolve('dist', folder), env: { ...process.env, COPYFILE_DISABLE: '1' }, stdio: 'inherit' })
  console.log(`TypeDown.app: linked with the SDK ${was}, says ${MAC_SDK}`)
}
// Writes the SDK into the build version of a Mach-O file for one processor, and returns the one it had.
function setSdk(exe, sdk) {
  const [major, minor] = sdk.split('.').map(Number)
  if (exe.readUInt32LE(0) !== 0xfeedfacf) throw Error('Not a Mach-O file for one processor')
  for (let n = exe.readUInt32LE(16), at = 32; n--; at += exe.readUInt32LE(at + 4)) if (exe.readUInt32LE(at) === 0x32) {
    const was = exe.readUInt32LE(at + 16)
    exe.writeUInt32LE(major << 16 | minor << 8, at + 16)
    return `${was >> 16}.${was >> 8 & 255}`
  }
  throw Error('The app does not say which SDK it was linked with')
}
// A runner that unwinds calls the system to raise a panic, and one that aborts never does (`runnerFlags`).
function verifyUnwinds(platform, folder = platform) {
  const file = `dist/${folder}/` + { windows: 'TypeDown/TypeDown.exe', macos: 'TypeDown.app/Contents/MacOS/TypeDown',
    linux: 'TypeDown/TypeDown' }[platform]
  if (!readFileSync(resolve(file)).includes(platform === 'windows' ? '_CxxThrowException' : '_Unwind_RaiseException'))
    throw Error(`${file} aborts on a panic, where NSH unwinds to stop a computation`)
}
// The Windows runner leaves out NSH's code highlighting, loads pictures from the web and decodes WebP, and
// carries the version, icon and manifest NSH gives its runners.
function verifyRunner() {
  const exe = readFileSync(resolve('dist/windows/TypeDown/TypeDown.exe')), wide = text => Buffer.from(text, 'utf16le')
  const { version } = JSON.parse(readFileSync('nsh.json', 'utf8')), product = exe.indexOf(wide('ProductVersion'))
  const checks = [[!exe.includes('syntect'), 'leaves out syntect'], [exe.includes('ureq'), 'loads web pictures'],
    [exe.includes('image-webp'), 'decodes WebP'], [exe.includes('PerMonitorV2'), 'is per-monitor DPI aware'],
    [product >= 0 && exe.subarray(product, product + 96).includes(wide(version)), `is version ${version}`]]
  for (const [ok, what] of checks) if (!ok) throw Error(`TypeDown.exe no longer ${what}`)
  console.log(`TypeDown.exe: ${exe.length} bytes; ${checks.map(([, what]) => what).join(', ')}`)
}
function verifyMacRunner(folder) {
  const exe = readFileSync(resolve(`dist/${folder}/TypeDown.app/Contents/MacOS/TypeDown`))
  if (exe.includes('syntect')) throw Error('TypeDown.app still includes syntect')
  console.log(`TypeDown.app: ${exe.length} bytes; leaves out syntect`)
}
const [task, ...args] = process.argv.slice(2), cores = availableParallelism()
// Runs the test files whose names start with `prefix`, `jobs` at a time, each with an NSH of its own. What one says is
// shown when it ends, so the results stay apart. Every file runs, whatever another one did, and the largest go first,
// so none is left to run alone at the end. One that fails beside others runs once more by itself, and that decides:
// the others take time from it, and on a desktop they share the activation too. `part` is a share of them, 1/2 or 2/2,
// for two machines to split.
async function suite(folder, { prefix = '', jobs = 1, part = '1/1' } = {}, ...flags) {
  const all = readdirSync(folder).filter(file => file.startsWith(prefix) && /\.test\.tsx?$/.test(file))
    .map(file => `${folder}/${file}`).sort((a, b) => statSync(b).size - statSync(a).size || (a < b ? -1 : 1))
  const [nth, of] = part.split('/').map(Number), shares = Array.from({ length: of }, () => ({ size: 0, files: [] }))
  // Each goes to the share that has least so far.
  for (const file of all) {
    const least = shares.reduce((a, b) => b.size < a.size ? b : a)
    least.size += statSync(file).size
    least.files.push(file)
  }
  const files = shares[nth - 1]?.files ?? []
  if (!files.length) throw Error(`No tests found in ${folder} for part ${part}`)
  const began = Date.now(), beside = Math.min(jobs, files.length)
  const work = async (queue, failed) => {
    for (let file; file = queue.shift();) {
      const child = spawn(binary, ['test', file, ...flags], { env: environment(), stdio: ['ignore', 'pipe', 'pipe'] })
      const said = []
      for (const stream of [child.stdout, child.stderr]) stream.on('data', data => said.push(data))
      const status = await new Promise((done, fail) => child.on('error', fail).on('close', done))
      process.stdout.write(`\n${file}\n${Buffer.concat(said)}`)
      if (status !== 0) failed.push(file)
    }
  }
  let failed = []; const queue = [...files]
  // When an nshm crate is configured, warm `.nsh/rust` and the test host once on the smallest file before fanning
  // out parallel workers so concurrent `nsh test` invocations never contend on `.nsh/` generation or Cargo locks.
  if (beside > 1 && queue.length > 1 && JSON.parse(readFileSync('nsh.json', 'utf8')).dependencies) {
    await work([queue.pop()], failed)
  }
  await Promise.all(Array.from({ length: beside }, () => work(queue, failed)))
  if (failed.length && beside > 1) {
    console.log(`\nFailed beside others, and now each by itself:\n${failed.join('\n')}`)
    const again = failed; failed = []
    await work(again, failed)
  }
  console.log(`\n${files.length} test files in ${Math.round((Date.now() - began) / 1000)} s, ${failed.length} failed`)
  if (failed.length) { console.error(failed.join('\n')); process.exit(1) }
}
if (isMain) switch (task) {
  case 'types': run('check'); break
  case 'check':
    run('check')
    execFileSync(process.execPath, ['--test', 'tests/packaging.test.mjs'], { stdio: 'inherit' })
    await suite('tests', { jobs: cores })
    break
  // What a benchmark measures has the machine to itself.
  case 'test':
    if (args[0] === 'tests') await suite('tests', { jobs: cores }, ...args.slice(1))
    else if (args[0] === 'bench') await suite('bench', {}, ...args.slice(1))
    else run(task, ...args)
    break
  // A few run side by side. On the desktop of a Windows machine in CI a window that opens takes the activation from
  // another, whose menu then closes, so there they run one at a time. A desktop someone works at does not let it.
  case 'native': {
    const part = /^\d\/\d$/.test(args[0] ?? '') ? args.shift() : undefined
    const jobs = process.env.CI && target === 'windows' ? 1 : Math.min(4, Math.max(2, cores >> 1))
    await suite('tests', { prefix: 'ui-', jobs, part }, '--target', target, '--headless', ...args)
    break
  }
  // On-demand manual screenshot refresh using the native offscreen host (isolated from user APPDATA/registry).
  case 'shots':
    run('test', 'scripts/shots.test.ts', '--target', target, '--headless', ...args)
    break
  case 'package': {
    if (args.includes('--help')) { run('package', '--help'); break }
    const platform = args[0] ?? target
    if (!['macos', 'windows', 'linux'].includes(platform)) throw Error(`Unsupported target ${platform}`)
    await runtime(platform)
    if (platform === 'linux') linuxStart()
    // Only a Linux of the same processor runs the tools that make it, which is what CI packages on. A Nix build has
    // no network to fetch them with, and no use for it.
    const image = platform === 'linux' && machine === 'linux-x86_64' && !process.env.TYPEDOWN_NSH &&
      !args.some(arg => /^--format(?:=|$)/.test(arg))
    if (image) await appImageTool()
    // A Mac packages for its own processor, or with --arch for the other, into a folder of its own.
    const arch = platform === 'macos' ? args[args.indexOf('--arch') + 1 || args.length] : undefined
    const folder = arch ? `macos-${arch}` : platform
    run('package', '--target', platform, '-o', `dist/${folder}`, ...(platform === 'macos' ? ['--sign', '-'] : []),
      ...(image ? ['--format', 'appimage'] : []), ...args.slice(1))
    if (platform === 'macos') sameMac(folder, args)
    verifyPackage(platform, folder)
    verifyUnwinds(platform, folder)
    if (arch) {
      const built = execFileSync('lipo', ['-archs', `dist/${folder}/TypeDown.app/Contents/MacOS/TypeDown`], { encoding: 'utf8' })
      if (built.trim() !== arch) throw Error(`The app for ${arch} runs on ${built.trim()}`)
    }
    const lean = platform === 'windows' && windows && !args.some(arg => /^--(?:sign|format)(?:=|$)/.test(arg)) ||
      platform === 'macos' && target === 'macos' && !args.some(arg => /^--format(?:=|$)/.test(arg))
    if (platform === 'windows') { stripWindows(); if (lean) verifyRunner(); stripWindowsAppJson(); patchWindowsIss(); zipWindows() }
    if (platform === 'macos' && lean) verifyMacRunner(folder)
    if (platform === 'linux') verifyLinux(!process.env.TYPEDOWN_NSH && brings())
    updateArchive(platform, folder)
    if (image) appImage()
    // Where Debian's own tool is, as on the Ubuntu that CI packages on.
    if (image && spawnSync('dpkg-deb', ['--version']).status === 0) debian()
    break
  }
  case 'manifest': manifest(...args); break
  default: run(task ?? '--version', ...args)
}
