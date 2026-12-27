import { lstat, readFile, readdir } from 'fs/promises'
import { join, resolve } from 'path'
import { pathToFileURL } from 'url'
import { setTextSelection } from 'nsh/base'
import { afterEach, expect, test } from 'nsh/test'
import project from '../nsh.json'
import { configure, exportPreferencesJson, loadPreferences, parsePreferencesJson, prefs } from '../src/commands'
import { removeRecovery, stashImage } from '../src/disk'
import { EXTERNAL_EXECUTE } from '../src/external'
import { IMAGE_UPLOAD_DEFAULTS, UPLOAD_EXECUTE, buildPailDest, cleanPailAccount, cleanPailBucket,
  cleanPailPrefix, clearUploadProbeCache, isValidPailBucket, parsePailCpOutput, parsePailUrlOutput,
  parsePicGoOutput, probeUploader, sanitizeUploadPrefs, testUploader, uploadConfigOf, uploadImage,
  validateImageUrl, type UploadRunner } from '../src/upload'
import { createWorkspace, type Workspace } from '../src/workspace'
import { inFolder, launch } from './kit'

const png = (byte: number) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, byte])

let w: Workspace | undefined
afterEach(async () => {
  for (const tab of w?.tabs() ?? []) {
    tab.dispose()
    await removeRecovery(tab.id)
  }
  w = undefined
  clearUploadProbeCache()
  loadPreferences(null)
})

test('nsh.json and verifyPackage allowlist include pail/picgo/piclist and keep network.http GET-only', async () => {
  expect(project.capabilities.process.execute).toEqual([...EXTERNAL_EXECUTE, ...UPLOAD_EXECUTE])
  expect(project.capabilities.process.execute.every(cmd => !/[*?]/.test(cmd) && !/(?:^|\/)(?:sh|bash|zsh|cmd|powershell)$/i.test(cmd)))
    .toBe(true)
  expect(project.capabilities.network.http).toEqual([{ host: '*', methods: ['GET'], schemes: ['http', 'https'] }])
  // Confirm verifyPackage in scripts/nsh.mjs asserts the exact same allowlist.
  const nshScript = await readFile(resolve('scripts/nsh.mjs'), 'utf8')
  for (const entry of UPLOAD_EXECUTE) expect(nshScript).toContain(`'${entry}'`)
})

test('upload preferences default to disabled, sanitize cleanly, and round-trip in backup JSON', () => {
  loadPreferences(null)
  expect(uploadConfigOf(prefs())).toEqual({
    provider: 'none',
    autoUpload: false,
    pailBucket: '',
    pailPrefix: '',
    pailAccount: '',
    pailUrlKind: '',
    pailConflict: '',
  })
  expect(cleanPailBucket('  s3://my-bucket/  ')).toBe('my-bucket')
  expect([isValidPailBucket('my-bucket'), isValidPailBucket('media.2026_1'), isValidPailBucket('bad..bucket'),
    isValidPailBucket('bad/bucket'), isValidPailBucket('')]).toEqual([true, true, false, false, false])
  expect(cleanPailPrefix(' /blog\\2026/../images// ')).toBe('blog/2026/images')
  expect([cleanPailAccount('  r2 main\t'), cleanPailAccount('--flag'), cleanPailAccount('---')])
    .toEqual(['r2main', 'flag', ''])

  const dirty = sanitizeUploadPrefs({
    ...IMAGE_UPLOAD_DEFAULTS,
    imageUploader: 'custom-http' as 'none',
    imageAutoUpload: 'yes' as unknown as boolean,
    pailBucket: 's3://notes-img/',
    pailPrefix: '/posts//img/',
    pailAccount: ' prod ',
    pailUrlKind: 'signed' as '',
    pailConflict: 'explode' as '',
  })
  expect(dirty).toEqual({
    imageUploader: 'none',
    imageAutoUpload: false,
    pailBucket: 'notes-img',
    pailPrefix: 'posts/img',
    pailAccount: 'prod',
    pailUrlKind: '',
    pailConflict: '',
  })

  configure({
    imageUploader: 'pail',
    imageAutoUpload: true,
    pailBucket: 's3://team-assets/',
    pailPrefix: '/notes/2026/',
    pailAccount: 'r2',
    pailUrlKind: 'cdn',
    pailConflict: 'rename',
  }, false)
  const exported = exportPreferencesJson()
  const imported = parsePreferencesJson(exported)
  expect(imported).toMatchObject({
    imageUploader: 'pail',
    imageAutoUpload: true,
    pailBucket: 'team-assets',
    pailPrefix: 'notes/2026',
    pailAccount: 'r2',
    pailUrlKind: 'cdn',
    pailConflict: 'rename',
  })
})

test('URL validator accepts only http(s) URLs and rejects unsafe or malformed destinations', () => {
  expect(validateImageUrl('https://cdn.example.com/blog/shot.png')).toBe('https://cdn.example.com/blog/shot.png')
  expect(validateImageUrl('http://img.local:8080/a.jpg?v=1#top')).toBe('http://img.local:8080/a.jpg?v=1#top')
  expect(validateImageUrl('<https://cdn.example.com/a(1).png>')).toBe('https://cdn.example.com/a%281%29.png')
  for (const bad of [
    '', '   ', 'javascript:alert(1)', 'file:///etc/passwd', 'data:image/png;base64,AAAA',
    'ftp://cdn.example.com/a.png', 's3://my-bucket/a.png', '/assets/a.png',
    'https://cdn.example.com/has space.png', 'https://cdn.example.com/a\nb.png', 'not-a-url',
  ]) {
    expect([bad, validateImageUrl(bad)]).toEqual([bad, null])
  }
})

test('PicGo / PicList stdout parser handles human-readable logs, ANSI escapes, Markdown and JSON outputs', () => {
  const classic = [
    '\x1b[34m[PicGo INFO]:\x1b[0m Before transform',
    '[PicGo INFO]: Transforming...',
    '[PicGo INFO]: Uploading...',
    '\x1b[32m[PicGo SUCCESS]:\x1b[0m',
    'https://i.example.net/2026/05/shot.png',
  ].join('\n')
  expect(parsePicGoOutput(classic)).toBe('https://i.example.net/2026/05/shot.png')

  expect(parsePicGoOutput('[PicGo SUCCESS]: https://cdn.example.org/pic.webp')).toBe('https://cdn.example.org/pic.webp')
  expect(parsePicGoOutput('[PicList SUCCESS]: ![shot](https://img.example.org/a(1).png)')).toBe('https://img.example.org/a%281%29.png')
  expect(parsePicGoOutput('https://bare.example.com/pic.jpg\n')).toBe('https://bare.example.com/pic.jpg')
  expect(parsePicGoOutput(JSON.stringify([{ imgUrl: 'https://json.example.com/pic.png', fileName: 'pic.png' }])))
    .toBe('https://json.example.com/pic.png')
  expect(parsePicGoOutput(JSON.stringify({ success: true, result: ['https://list.example.com/a.png'] })))
    .toBe('https://list.example.com/a.png')

  // Rejects invalid URLs or error-only logs.
  expect(parsePicGoOutput('[PicGo SUCCESS]: javascript:alert(1)')).toBeNull()
  expect(parsePicGoOutput('[PicGo SUCCESS]: file:///tmp/shot.png')).toBeNull()
  expect(parsePicGoOutput('[PicGo ERROR]: upload failed (https://docs.picgo.app/error)')).toBeNull()
  expect(parsePicGoOutput('')).toBeNull()
})

test('Pail cp and url parsers handle NDJSON destinations, rename updates, errors and plain/JSON URL output', () => {
  expect(buildPailDest('my-bucket', 'blog/2026', 'shot.png')).toBe('s3://my-bucket/blog/2026/shot.png')
  expect(buildPailDest('my-bucket', '', 'shot.png')).toBe('s3://my-bucket/shot.png')

  const renamedNdjson = [
    JSON.stringify({ type: 'item', dest: 's3://my-bucket/blog/shot-2.png', bytes: 123 }),
    JSON.stringify({ type: 'summary', uploaded: 1 }),
  ].join('\n')
  expect(parsePailCpOutput(renamedNdjson, 's3://my-bucket/blog/shot.png', 'my-bucket')).toEqual({
    ok: true, destUri: 's3://my-bucket/blog/shot-2.png',
  })

  const keyOnlyJson = JSON.stringify({ type: 'item', key: 'media/renamed.webp' })
  expect(parsePailCpOutput(keyOnlyJson, 's3://my-bucket/media/orig.webp', 'my-bucket')).toEqual({
    ok: true, destUri: 's3://my-bucket/media/renamed.webp',
  })

  // Malformed s3:// URIs with spaces or control chars are ignored in favor of fallbackUri.
  expect(parsePailCpOutput(JSON.stringify({ type: 'item', dest: 's3://my-bucket/bad key.png' }),
    's3://my-bucket/safe.png', 'my-bucket')).toEqual({ ok: true, destUri: 's3://my-bucket/safe.png' })
  expect(parsePailCpOutput(JSON.stringify({ type: 'item', dest: 's3://my-bucket/bad\nkey.png' }),
    's3://my-bucket/safe.png', 'my-bucket')).toEqual({ ok: true, destUri: 's3://my-bucket/safe.png' })

  const errNdjson = JSON.stringify({ type: 'error', message: 'AccessDenied: invalid credentials' })
  expect(parsePailCpOutput(errNdjson, 's3://my-bucket/a.png', 'my-bucket')).toEqual({
    ok: false, message: 'AccessDenied: invalid credentials',
  })

  expect(parsePailUrlOutput('https://cdn.example.com/blog/shot-2.png\n')).toBe('https://cdn.example.com/blog/shot-2.png')
  expect(parsePailUrlOutput(JSON.stringify({ url: 'https://pub.example.com/blog/shot-2.png' })))
    .toBe('https://pub.example.com/blog/shot-2.png')
  expect(parsePailUrlOutput('s3://my-bucket/blog/shot-2.png')).toBeNull()
  expect(parsePailUrlOutput('javascript:void(0)')).toBeNull()
})

test('probeUploader and testUploader check macOS Homebrew paths, missing/denied CLIs and Pail bucket readiness', async () => {
  const macTried: { cmd: string; args: string[] }[] = []
  const macRunner: UploadRunner = async (cmd, args) => {
    macTried.push({ cmd, args })
    if (cmd === '/opt/homebrew/bin/pail' && args[0] === 'version') return { code: 0, stdout: 'pail 0.9.6\n', stderr: '' }
    throw Object.assign(Error('missing'), { code: 'ENOENT' })
  }
  expect(await probeUploader('pail', macRunner, 'macos', true)).toEqual({
    tool: 'pail', ok: true, command: '/opt/homebrew/bin/pail', version: 'pail 0.9.6',
  })
  expect(macTried).toEqual([
    { cmd: 'pail', args: ['version'] },
    { cmd: '/opt/homebrew/bin/pail', args: ['version'] },
  ])

  // Pail binary found, but bucket missing -> testUploader flags missing bucket while reporting probe ok.
  const noBucket = await testUploader({
    ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'pail', pailBucket: '',
  }, macRunner, 'macos', (_zh, en) => en)
  expect(noBucket.ok).toBe(false)
  expect(noBucket.probe?.ok).toBe(true)
  expect(noBucket.message).toMatch(/bucket/i)

  const withBucket = await testUploader({
    ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'pail', pailBucket: 'my-bucket',
  }, macRunner, 'macos', (_zh, en) => en)
  expect(withBucket.ok).toBe(true)
  expect(withBucket.message).toContain('pail 0.9.6')

  // Windows/Linux check PATH binary only.
  const winTried: string[] = []
  const missingRunner: UploadRunner = async cmd => {
    winTried.push(cmd)
    throw Object.assign(Error('missing'), { code: 'ENOENT' })
  }
  expect(await probeUploader('picgo', missingRunner, 'windows', true)).toEqual({ tool: 'picgo', ok: false, reason: 'missing' })
  expect(winTried).toEqual(['picgo'])

  const deniedRunner: UploadRunner = async () => { throw Object.assign(Error('denied'), { code: 'ERR_ACCESS_DENIED' }) }
  expect(await probeUploader('piclist', deniedRunner, 'linux', true)).toEqual({ tool: 'piclist', ok: false, reason: 'denied' })
})

test('uploadImage executes Pail CLI with defaults or custom account/kind/conflict and cleans up temp files', () =>
  inFolder({ 'photo.png': png(7) }, async root => {
    const tempBase = join(root, 'data')
    const calls: { command: string; args: string[] }[] = []

    // 1. Pail defaults: omits --account, --conflict, --kind
    const defaultRunner: UploadRunner = async (command, args) => {
      calls.push({ command, args })
      if (args[0] === 'version') return { code: 0, stdout: 'pail 0.9.6', stderr: '' }
      if (args[0] === 'cp') return { code: 0, stdout: JSON.stringify({ type: 'summary', uploaded: 1 }), stderr: '' }
      if (args[0] === 'url') return { code: 0, stdout: 'https://pub.r2.dev/shot.png\n', stderr: '' }
      throw Error('unexpected')
    }
    const url1 = await uploadImage(
      { name: 'shot.png', data: png(1) },
      { provider: 'pail', autoUpload: true, pailBucket: 'media', pailPrefix: '', pailAccount: '', pailUrlKind: '', pailConflict: '' },
      { runner: defaultRunner, os: 'linux', tempBase },
    )
    expect(url1).toBe('https://pub.r2.dev/shot.png')
    expect(calls[1].args.slice(0, 3)).toEqual(['cp', '--json', '--quiet'])
    expect(calls[1].args).not.toContain('--account')
    expect(calls[1].args).not.toContain('--conflict')
    expect(calls[1].args[4]).toBe('s3://media/shot.png')
    expect(calls[2].args).toEqual(['url', 's3://media/shot.png'])
    // Temp staging file & directory removed cleanly.
    expect(await readdir(join(tempBase, 'temp-upload'))).toEqual([])

    // 2. Pail custom options + renamed destination from NDJSON + existing file path (never deleted)
    calls.length = 0
    const customRunner: UploadRunner = async (command, args) => {
      calls.push({ command, args })
      if (args[0] === 'version') return { code: 0, stdout: 'pail 0.9.6', stderr: '' }
      if (args[0] === 'cp') {
        return { code: 0, stdout: JSON.stringify({ type: 'item', dest: 's3://assets/blog/2026/photo-2.png' }) + '\n', stderr: '' }
      }
      if (args[0] === 'url') return { code: 0, stdout: 'https://cdn.example.com/blog/2026/photo-2.png\n', stderr: '' }
      throw Error('unexpected')
    }
    const localFile = join(root, 'photo.png')
    const url2 = await uploadImage(
      { name: '', data: localFile },
      {
        provider: 'pail', autoUpload: true,
        pailBucket: 'assets', pailPrefix: 'blog/2026', pailAccount: 'r2-main', pailUrlKind: 'cdn', pailConflict: 'rename',
      },
      { runner: customRunner, os: 'linux', tempBase },
    )
    expect(url2).toBe('https://cdn.example.com/blog/2026/photo-2.png')
    expect(calls[1].args).toEqual([
      'cp', '--json', '--quiet', '--account', 'r2-main', '--conflict', 'rename',
      localFile, 's3://assets/blog/2026/photo.png',
    ])
    expect(calls[2].args).toEqual(['url', '--account', 'r2-main', '--kind', 'cdn', 's3://assets/blog/2026/photo-2.png'])
    // Original file on disk stays intact.
    expect(await lstat(localFile).then(s => s.isFile(), () => false)).toBe(true)

    // 3. PicGo & PicList CLI execution and invalid URL rejection
    const picgoCalls: string[][] = []
    const picgoRunner: UploadRunner = async (_cmd, args) => {
      picgoCalls.push(args)
      if (args[0] === '--version') return { code: 0, stdout: '1.5.8', stderr: '' }
      return { code: 0, stdout: '[PicGo INFO]: Uploading...\n[PicGo SUCCESS]:\nhttps://img.example.com/picgo.png\n', stderr: '' }
    }
    expect(await uploadImage(
      { name: 'picgo.png', data: png(2) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'picgo', autoUpload: true },
      { runner: picgoRunner, os: 'windows', tempBase },
    )).toBe('https://img.example.com/picgo.png')
    expect(picgoCalls[1][0]).toBe('u')
    expect(await readdir(join(tempBase, 'temp-upload'))).toEqual([])

    const badUrlRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.5.8', stderr: '' }
      return { code: 0, stdout: '[PicList SUCCESS]: javascript:alert(1)\n', stderr: '' }
    }
    await expect(uploadImage(
      { name: 'bad.png', data: png(3) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'piclist', autoUpload: true },
      { runner: badUrlRunner, os: 'windows', tempBase },
    )).rejects.toThrow(/valid http\(s\) image URL/)
    expect(await readdir(join(tempBase, 'temp-upload'))).toEqual([])
  }))

test('workspace image insert/drop respects disabled-by-default, uploads on opt-in, shows busy progress and falls back safely', () =>
  inFolder({ 'note.md': '图：', 'dropped.png': png(9), 'fake.png': '<svg/>' }, async root => {
    const file = join(root, 'note.md'), tempDir = join(root, 'stash')
    let calls = 0
    const seenBusy: { text: string; progress?: number; hasCancel: boolean }[] = []

    // 1. Disabled by default (even when provider is configured, autoUpload=false stays local).
    const neverRunner: UploadRunner = async () => { calls++; throw Error('should not run') }
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), neverRunner)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'en', imageUploader: 'pail', pailBucket: 'media', imageAutoUpload: false }, false)
    await w.image([{ name: 'local.png', data: png(1) }])
    expect(calls).toBe(0)
    expect(w.active().snapshot()).toBe('图：![](assets/local.png)')
    w.active().dispose()
    for (const tab of w.tabs()) tab.dispose()

    // 2. Opt-in PicList upload succeeds, updates busyTask during upload, clears busyTask after, creates no local copy.
    const okRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.8.0', stderr: '' }
      const b = w?.busyTask()
      if (b) seenBusy.push({ text: b.text, progress: b.progress, hasCancel: !!b.action })
      return { code: 0, stdout: '[PicList SUCCESS]: https://cdn.example.com/u/remote.png\n', stderr: '' }
    }
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), okRunner)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'en', imageUploader: 'piclist', imageAutoUpload: true }, false)
    await w.image([{ name: 'remote.png', data: png(2) }])
    expect(w.active().snapshot()).toBe('图：![](https://cdn.example.com/u/remote.png)')
    expect(w.busyTask()).toBeUndefined()
    expect(w.toast()).toBeUndefined()
    expect(seenBusy.length).toBe(1)
    expect(seenBusy[0]).toMatchObject({ text: 'Uploading image…', hasCancel: true })
    // Fake image still rejects with EINVAL without falling back.
    await expect(w.drop([pathToFileURL(join(root, 'fake.png')).href])).rejects.toMatchObject({ code: 'EINVAL' })
    for (const tab of w.tabs()) tab.dispose()

    // 3. CLI timeout falls back to local assets/ without losing the image and warns via toast.
    const timeoutRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.8.0', stderr: '' }
      throw Object.assign(Error('timed out'), { code: 'ETIMEDOUT' })
    }
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), timeoutRunner)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'en', imageUploader: 'picgo', imageAutoUpload: true }, false)
    await w.image([{ name: 'fallback.png', data: png(3) }])
    expect(w.active().snapshot()).toBe('图：![](assets/fallback.png)')
    expect(w.busyTask()).toBeUndefined()
    expect(w.toast()?.warning).toBe(true)
    expect(w.toast()?.text).toMatch(/timed out/i)
    expect(w.toast()?.text).toMatch(/saved locally/i)
    expect(await lstat(join(root, 'assets', 'fallback.png')).then(s => s.isFile(), () => false)).toBe(true)
    for (const tab of w.tabs()) tab.dispose()

    // 4. User cancels upload from busyTask action -> falls back to local storage for all images and notifies clearly.
    const hangingRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.8.0', stderr: '' }
      // Trigger the busy toast's Cancel action while upload is in flight.
      setTimeout(() => w?.busyTask()?.action?.run(), 10)
      return new Promise(() => { /* Never resolves on its own; AbortSignal must unblock it. */ })
    }
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), hangingRunner)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'zh', imageUploader: 'picgo', imageAutoUpload: true }, false)
    await w.image([{ name: 'cancel1.png', data: png(4) }, { name: 'cancel2.png', data: png(5) }])
    expect(w.active().snapshot()).toBe('图：![](assets/cancel1.png)![](assets/cancel2.png)')
    expect(w.busyTask()).toBeUndefined()
    expect(w.toast()).toEqual({ text: '已取消图片上传，已改存到本地', warning: true })
    for (const tab of w.tabs()) tab.dispose()

    // 5. Toggling Reading Mode on while an upload is in flight prevents insertion into the read-only document.
    const readingRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.8.0', stderr: '' }
      w!.active().fresh.set(false)
      w!.toggleReading()
      return { code: 0, stdout: '[PicList SUCCESS]: https://cdn.example.com/u/late.png\n', stderr: '' }
    }
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), readingRunner)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'en', imageUploader: 'piclist', imageAutoUpload: true }, false)
    await w.image([{ name: 'late.png', data: png(6) }])
    expect(w.reading()).toBe(true)
    expect(w.active().snapshot()).toBe('图：')
    expect(w.busyTask()).toBeUndefined()
  }))

test('Preferences Image Upload section stays minimal when off and reveals provider controls cleanly when enabled', async () => {
  const app = await launch({ reducedMotion: true })
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  expect(app.shows('id:image-upload')).toBe(true)
  expect(app.shows('id:image-uploader-none')).toBe(true)
  expect(app.shows('id:image-auto-upload')).toBe(false)
  expect(app.shows('id:pail-bucket')).toBe(false)

  // Selecting Pail reveals auto-upload toggle, Pail options and CLI test control.
  await app.press('id:image-uploader-pail')
  await app.waitFor('id:pail-bucket')
  for (const id of ['image-auto-upload', 'pail-bucket', 'pail-prefix', 'pail-url-kind-default',
    'pail-url-kind-cdn', 'pail-url-kind-public', 'pail-conflict-default', 'pail-conflict-rename',
    'pail-account', 'image-upload-status', 'image-upload-test']) {
    expect([id, app.shows('id:' + id)]).toEqual([id, true])
  }
  await app.waitUntil(() => (app.storage().preferences ?? '').includes('"imageUploader":"pail"'))

  // Typing into pail-bucket and toggling image-auto-upload before blur must not wipe the uncommitted bucket input.
  await app.type('id:pail-bucket', 'draft-bucket')
  await app.press('id:image-auto-upload')
  await app.waitUntil(() => (app.storage().preferences ?? '').includes('"imageAutoUpload":true'))
  expect(app.value('id:pail-bucket')).toBe('draft-bucket')
  expect(app.shows('id:pail-bucket-warning')).toBe(false)

  // Selecting PicGo hides Pail-specific inputs while keeping auto-upload and CLI check visible.
  await app.press('id:image-uploader-picgo')
  await app.waitFor('id:pail-bucket', { state: 'gone' })
  expect(app.shows('id:image-auto-upload')).toBe(true)
  expect(app.shows('id:image-upload-test')).toBe(true)

  // Switching back to Off collapses the section cleanly.
  await app.press('id:image-uploader-none')
  await app.waitFor('id:image-auto-upload', { state: 'gone' })
}, 60000)
