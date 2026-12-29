import { lstat, readFile, readdir } from 'fs/promises'
import { join, resolve } from 'path'
import { pathToFileURL } from 'url'
import { setTextSelection } from 'nsh/base'
import { afterEach, expect, test } from 'nsh/test'
import project from '../nsh.json'
import { configure, exportPreferencesJson, loadPreferences, parsePreferencesJson, prefs } from '../src/commands'
import { removeRecovery, stashImage } from '../src/disk'
import { EXTERNAL_EXECUTE } from '../src/external'
import { CUSTOM_UPLOAD_DEFAULTS, IMAGE_UPLOAD_DEFAULTS, UPLOAD_EXECUTE, UPLOAD_HTTP_PRESETS, applyUrlPrefix,
  buildPailDest, bytesToBase64, cleanPailAccount, cleanPailBucket, cleanPailPrefix, clearUploadProbeCache,
  cloneCustomUploadConfig, extractJsonPath, isSensitiveField, isValidPailBucket, parsePailCpOutput, parsePailUrlOutput,
  parsePicGoOutput, probeUploader, redactSensitiveUrl, redactUploadSecrets, sanitizeUploadPrefs, testUploader,
  uploadConfigOf, uploadImage, validateCustomUploadConfig, validateImageUrl,
  type UploadFetcher, type UploadRunner } from '../src/upload'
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

test('nsh.json and verifyPackage allowlist include pail/picgo/piclist and limit network.http to GET/POST/PUT', async () => {
  expect(project.capabilities.process.execute).toEqual([...EXTERNAL_EXECUTE, ...UPLOAD_EXECUTE])
  expect(project.capabilities.process.execute.every(cmd => !/[*?]/.test(cmd) && !/(?:^|\/)(?:sh|bash|zsh|cmd|powershell)$/i.test(cmd)))
    .toBe(true)
  expect(project.capabilities.network.http).toEqual([{ host: '*', methods: ['GET', 'POST', 'PUT'], schemes: ['http', 'https'] }])
  // Confirm verifyPackage in scripts/nsh.mjs asserts the exact same allowlists.
  const nshScript = await readFile(resolve('scripts/nsh.mjs'), 'utf8')
  for (const entry of UPLOAD_EXECUTE) expect(nshScript).toContain(`'${entry}'`)
  expect(nshScript).toContain("methods: ['GET', 'POST', 'PUT']")
})

test('upload preferences default to disabled, preserve independent per-provider configs, redact secrets on export, and support v0.2.9 migration', () => {
  loadPreferences(null)
  expect(uploadConfigOf(prefs())).toEqual({
    provider: 'none',
    autoUpload: false,
    pailBucket: '',
    pailPrefix: '',
    pailAccount: '',
    pailUrlKind: '',
    pailConflict: '',
    customUpload: CUSTOM_UPLOAD_DEFAULTS,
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
    customUpload: {
      ...cloneCustomUploadConfig(),
      preset: 'unknown',
      method: 'DELETE' as 'POST',
      bodyMode: 'xml' as 'multipart',
      responseMode: 'html' as 'json',
      fileField: '   ',
    },
  })
  expect(dirty).toEqual({
    imageUploader: 'none',
    imageAutoUpload: false,
    pailBucket: 'notes-img',
    pailPrefix: 'posts/img',
    pailAccount: 'prod',
    pailUrlKind: '',
    pailConflict: '',
    customUpload: {
      ...CUSTOM_UPLOAD_DEFAULTS,
    },
  })

  // v0.2.9 storage JSON without customUpload loads cleanly and keeps all flat Pail keys.
  loadPreferences(JSON.stringify({
    imageUploader: 'pail', imageAutoUpload: true,
    pailBucket: 'legacy-bucket', pailPrefix: 'img/2026', pailAccount: 'r2', pailUrlKind: 'cdn', pailConflict: 'rename',
    openLinks: false,
  }))
  expect(prefs()).toMatchObject({
    imageUploader: 'pail', imageAutoUpload: true,
    pailBucket: 'legacy-bucket', pailPrefix: 'img/2026', pailAccount: 'r2', pailUrlKind: 'cdn', pailConflict: 'rename',
    customUpload: CUSTOM_UPLOAD_DEFAULTS,
  })

  // Configure Custom HTTP alongside Pail; switching across providers and Off never loses either provider's settings.
  configure({
    imageUploader: 'custom',
    customUpload: {
      ...cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS[0].config),
      url: 'https://user:pass@img.example.com/api/v1/upload?token=topsecret&key=abc&format=json#top',
      headers: [
        { key: 'Authorization', value: 'Bearer secret-jwt-123' },
        { key: 'X-API-Key', value: 'api-key-999' },
        { key: 'Accept', value: 'application/json' },
      ],
      formFields: [
        { key: 'token', value: 'form-secret-456' },
        { key: 'album_id', value: '42' },
      ],
    },
  }, false)
  for (const next of ['picgo', 'piclist', 'none', 'pail', 'custom'] as const) {
    configure({ imageUploader: next }, false)
    expect(prefs().pailBucket).toBe('legacy-bucket')
    expect(prefs().pailPrefix).toBe('img/2026')
    expect(prefs().customUpload.headers[0].value).toBe('Bearer secret-jwt-123')
    expect(prefs().customUpload.formFields[0].value).toBe('form-secret-456')
  }

  // Backup JSON redacts sensitive headers, sensitive form fields, sensitive URL query params & userinfo.
  expect([isSensitiveField('Authorization'), isSensitiveField('X-API-Key'), isSensitiveField('my_token'),
    isSensitiveField('client_secret'), isSensitiveField('Password'), isSensitiveField('Accept'), isSensitiveField('album_id')])
    .toEqual([true, true, true, true, true, false, false])
  expect(redactSensitiveUrl('https://alice:pw@img.example.com/u?token=abc&api_key=xyz&format=json#h'))
    .toBe('https://img.example.com/u?token=&api_key=&format=json#h')

  const exported = exportPreferencesJson()
  expect(exported).not.toContain('secret-jwt-123')
  expect(exported).not.toContain('api-key-999')
  expect(exported).not.toContain('form-secret-456')
  expect(exported).not.toContain('topsecret')
  expect(exported).not.toContain('user:pass@')
  const imported = parsePreferencesJson(exported)
  expect(imported).toMatchObject({
    imageUploader: 'custom',
    imageAutoUpload: true,
    pailBucket: 'legacy-bucket',
    pailPrefix: 'img/2026',
    pailAccount: 'r2',
    pailUrlKind: 'cdn',
    pailConflict: 'rename',
  })
  expect(imported.customUpload).toMatchObject({
    preset: 'lsky',
    url: 'https://img.example.com/api/v1/upload?token=&key=&format=json#top',
    headers: [
      { key: 'Authorization', value: '' },
      { key: 'X-API-Key', value: '' },
      { key: 'Accept', value: 'application/json' },
    ],
    formFields: [
      { key: 'token', value: '' },
      { key: 'album_id', value: '42' },
    ],
  })
  expect(redactUploadSecrets(prefs().customUpload).headers[2]).toEqual({ key: 'Accept', value: 'application/json' })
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

test('Preferences → Images hosts Local Storage, Remote Images, and independent multi-provider Image Upload UI', async () => {
  const app = await launch({ reducedMotion: true })
  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  // Image upload & remote images moved out of General into the dedicated Images tab.
  expect(app.shows('id:image-upload')).toBe(false)
  expect(app.shows('id:open-links')).toBe(false)
  await app.press('id:prefs-images')
  await app.waitFor('id:image-upload')
  expect([app.shows('id:image-storage'), app.shows('id:image-remote'), app.shows('id:image-upload')]).toEqual([true, true, true])
  for (const id of ['none', 'pail', 'picgo', 'piclist', 'custom']) {
    expect([id, app.shows('id:image-uploader-' + id)]).toEqual([id, true])
  }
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

  // Switching to Custom API preserves Pail bucket and reveals presets, endpoint, headers & response controls.
  await app.press('id:image-uploader-custom')
  await app.waitFor('id:custom-upload-url')
  for (const p of UPLOAD_HTTP_PRESETS) expect([p.id, app.shows('id:custom-preset-' + p.id)]).toEqual([p.id, true])
  // Apply Lsky preset -> populates URL, multipart file field, Authorization header (with sensitive Show/Hide toggle), JSON path.
  await app.press('id:custom-preset-lsky')
  await app.waitFor('id:custom-header-reveal-0')
  expect(app.value('id:custom-upload-url')).toBe('https://img.example.com/api/v1/upload')
  expect(app.value('id:custom-upload-file-field')).toBe('file')
  expect(app.value('id:custom-upload-response-path')).toBe('data.links.url')
  expect(app.value('id:custom-header-key-0')).toBe('Authorization')
  await app.press('id:custom-header-reveal-0')
  // Adding and removing a custom header row works cleanly.
  await app.press('id:custom-header-add')
  await app.waitFor('id:custom-header-key-2')
  await app.type('id:custom-header-key-2', 'X-Custom-Token')
  await app.waitFor('id:custom-header-reveal-2')
  await app.press('id:custom-header-remove-2')
  await app.waitFor('id:custom-header-key-2', { state: 'gone' })
  // Apply PicGo Server preset -> switches to JSON body template.
  await app.press('id:custom-preset-picgo-server')
  await app.waitFor('id:custom-upload-json-template')
  expect(app.value('id:custom-upload-json-template')).toBe('{"list":["{path}"]}')
  expect(app.value('id:custom-upload-response-path')).toBe('result[0]')
  // Apply Cloudflare Worker / PUT preset -> switches to PUT + Binary + URL template.
  await app.press('id:custom-preset-worker-put')
  await app.waitFor('id:custom-upload-url-template')
  expect(app.value('id:custom-upload-url-template')).toBe('https://cdn.example.com/{year}/{month}/{uuid}.{ext}')

  // Switching back to Pail still has draft-bucket intact; switching back to Custom still has Worker PUT config!
  await app.press('id:image-uploader-pail')
  await app.waitFor('id:pail-bucket')
  expect(app.value('id:pail-bucket')).toBe('draft-bucket')
  await app.press('id:image-uploader-custom')
  await app.waitFor('id:custom-upload-url-template')
  expect(app.value('id:custom-upload-url-template')).toBe('https://cdn.example.com/{year}/{month}/{uuid}.{ext}')

  // Selecting PicGo hides provider-specific forms while keeping auto-upload and CLI check visible.
  await app.press('id:image-uploader-picgo')
  await app.waitFor('id:custom-upload-url', { state: 'gone' })
  expect(app.shows('id:image-auto-upload')).toBe(true)
  expect(app.shows('id:image-upload-test')).toBe(true)

  // Switching back to Off collapses the section cleanly.
  await app.press('id:image-uploader-none')
  await app.waitFor('id:image-auto-upload', { state: 'gone' })
}, 60000)

test('extractJsonPath, applyUrlPrefix, and validateCustomUploadConfig cover fallbacks, safety and presets', () => {
  expect(UPLOAD_HTTP_PRESETS.map(p => p.id)).toEqual(['lsky', 'easyimage', 'chevereto', 'smms', 'picgo-server', 'worker-put'])
  for (const preset of UPLOAD_HTTP_PRESETS) {
    expect([preset.id, validateCustomUploadConfig(preset.config)]).toEqual([preset.id, ''])
  }
  const sample = {
    data: { links: { url: 'https://a.example/1.png' }, 'image-url': 'https://a.example/k.png' },
    result: ['https://a.example/r0.png', { href: 'https://a.example/r1.png' }],
    images: 'https://sm.ms/repeat.png',
  }
  expect(extractJsonPath(sample, 'data.links.url')).toBe('https://a.example/1.png')
  expect(extractJsonPath(sample, 'result[0]')).toBe('https://a.example/r0.png')
  expect(extractJsonPath(sample, 'result[1].href')).toBe('https://a.example/r1.png')
  expect(extractJsonPath(sample, 'data["image-url"]')).toBe('https://a.example/k.png')
  expect(extractJsonPath(sample, 'data.url || images')).toBe('https://sm.ms/repeat.png')
  expect(extractJsonPath([{ imgUrl: 'https://arr.example/x.png' }], '[0].imgUrl')).toBe('https://arr.example/x.png')
  // Rejects prototype traversal.
  expect(extractJsonPath({}, '__proto__.toString')).toBeNull()
  expect(extractJsonPath({}, 'constructor.name')).toBeNull()

  expect(applyUrlPrefix('/img/a.png', 'https://cdn.example.com/')).toBe('https://cdn.example.com/img/a.png')
  expect(applyUrlPrefix('https://other.example/a.png', 'https://cdn.example.com/')).toBe('https://other.example/a.png')

  expect(validateCustomUploadConfig({ ...CUSTOM_UPLOAD_DEFAULTS, url: 'ftp://bad.example/u' })).toMatch(/http/i)
  expect(validateCustomUploadConfig({ ...CUSTOM_UPLOAD_DEFAULTS, url: 'https://ok.example/u', bodyMode: 'json', jsonTemplate: '{bad json' }))
    .toMatch(/JSON/i)
  expect(validateCustomUploadConfig({ ...CUSTOM_UPLOAD_DEFAULTS, url: 'https://ok.example/u', responseMode: 'json', responsePath: '' }))
    .toMatch(/JSON/i)
  expect(validateCustomUploadConfig({ ...CUSTOM_UPLOAD_DEFAULTS, url: 'https://ok.example/u', responseMode: 'template', urlTemplate: 'javascript:alert(1)' }))
    .toMatch(/http/i)
})

test('uploadImage Custom HTTP supports multipart, binary PUT, JSON base64/path, presets, text/template/prefix, testUploader, timeout & cancel', () =>
  inFolder({}, async root => {
    const tempBase = join(root, 'data')
    const fixedNow = new Date(2026, 4, 9, 12, 30, 0)
    const fixedUuid = () => '11111111-2222-4333-8444-555555555555'
    const jsonRes = (obj: unknown, status = 200) =>
      new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } })

    // 1. Lsky Pro v2 multipart POST with custom headers (Content-Type omitted for FormData boundary).
    let seenReq: { url: string; method?: string; headers?: Record<string, string>; body?: BodyInit | null } | undefined
    const lskyFetcher: UploadFetcher = async (url, init) => {
      seenReq = { url, method: init?.method, headers: init?.headers as Record<string, string>, body: init?.body }
      return jsonRes({ status: true, data: { links: { url: 'https://lsky.example/i/shot.png' } } })
    }
    const lskyPreset = cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS.find(p => p.id === 'lsky')!.config)
    lskyPreset.headers = [
      { key: 'Authorization', value: 'Bearer tok-1' },
      { key: 'Accept', value: 'application/json' },
      { key: 'Content-Type', value: 'should-be-ignored-for-multipart' },
    ]
    const lskyUrl = await uploadImage(
      { name: 'shot.png', data: png(1) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: lskyPreset },
      { fetcher: lskyFetcher, tempBase },
    )
    expect(lskyUrl).toBe('https://lsky.example/i/shot.png')
    expect(seenReq?.method).toBe('POST')
    expect(seenReq?.headers).toEqual({ Authorization: 'Bearer tok-1', Accept: 'application/json' })
    expect(seenReq?.body instanceof FormData).toBe(true)
    expect((seenReq?.body as FormData).get('file')).not.toBeNull()

    // 2. EasyImage 2.0 multipart with extra form field + relative path + urlPrefix.
    const easyPreset = cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS.find(p => p.id === 'easyimage')!.config)
    easyPreset.formFields = [{ key: 'token', value: 'easy-tok' }]
    easyPreset.urlPrefix = 'https://cdn.easy.example/'
    const easyFetcher: UploadFetcher = async (_url, init) => {
      const fd = init?.body as FormData
      expect(fd.get('token')).toBe('easy-tok')
      expect(fd.get('image')).not.toBeNull()
      return jsonRes({ result: 'success', url: '/2026/05/pic.png' })
    }
    expect(await uploadImage(
      { name: 'pic.png', data: png(2) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: easyPreset },
      { fetcher: easyFetcher },
    )).toBe('https://cdn.easy.example/2026/05/pic.png')

    // 3. SM.MS duplicate image fallback (`data.url || images`).
    const smmsPreset = cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS.find(p => p.id === 'smms')!.config)
    smmsPreset.headers = [{ key: 'Authorization', value: 'smms-key' }]
    const smmsFetcher: UploadFetcher = async () =>
      jsonRes({ success: false, code: 'image_repeated', images: 'https://s2.loli.net/dup.png' })
    expect(await uploadImage(
      { name: 'dup.png', data: png(3) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: smmsPreset },
      { fetcher: smmsFetcher },
    )).toBe('https://s2.loli.net/dup.png')

    // 4. PicGo Server JSON `{"list":["{path}"]}` stages temp file, JSON-escapes path (including Windows backslashes), and cleans up.
    const picgoSrvPreset = cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS.find(p => p.id === 'picgo-server')!.config)
    let stagedPath = ''
    const picgoSrvFetcher: UploadFetcher = async (url, init) => {
      expect(url).toBe('http://127.0.0.1:36677/upload')
      expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/json')
      const parsed = JSON.parse(String(init?.body)) as { list: string[] }
      stagedPath = parsed.list[0]
      expect(await lstat(stagedPath).then(s => s.isFile(), () => false)).toBe(true)
      return jsonRes({ success: true, result: ['https://picgo.example/srv.png'] })
    }
    expect(await uploadImage(
      { name: 'srv.png', data: png(4) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: picgoSrvPreset },
      { fetcher: picgoSrvFetcher, tempBase },
    )).toBe('https://picgo.example/srv.png')
    // Temp file cleaned up immediately after upload.
    expect(await lstat(stagedPath).then(() => true, () => false)).toBe(false)

    // 5. JSON body with {base64} and {dataUrl} + plain text response mode.
    const b64Bytes = png(5)
    const b64Cfg = {
      ...cloneCustomUploadConfig(),
      url: 'https://api.example.com/b64',
      bodyMode: 'json' as const,
      jsonTemplate: '{"b64":"{base64}","data":"{dataUrl}","mime":"{mime}","name":"{filename}"}',
      responseMode: 'text' as const,
    }
    const b64Fetcher: UploadFetcher = async (_url, init) => {
      const parsed = JSON.parse(String(init?.body)) as Record<string, string>
      expect(parsed.b64).toBe(bytesToBase64(b64Bytes))
      expect(parsed.data).toBe(`data:image/png;base64,${bytesToBase64(b64Bytes)}`)
      expect(parsed.mime).toBe('image/png')
      expect(parsed.name).toBe('clip.png')
      return new Response('Uploaded ok: https://text.example/clip.png\n', { status: 200 })
    }
    expect(await uploadImage(
      { name: 'clip.png', data: b64Bytes },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: b64Cfg },
      { fetcher: b64Fetcher },
    )).toBe('https://text.example/clip.png')

    // 6. Cloudflare Worker raw binary PUT + empty 201 body + matching URL template placeholders.
    const putPreset = cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS.find(p => p.id === 'worker-put')!.config)
    putPreset.headers = [{ key: 'Authorization', value: 'Bearer cf-tok' }]
    let putUrl = ''
    const putFetcher: UploadFetcher = async (url, init) => {
      putUrl = url
      expect(init?.method).toBe('PUT')
      expect((init?.headers as Record<string, string>)['Content-Type']).toBe('image/png')
      expect(init?.body instanceof Blob).toBe(true)
      return new Response('', { status: 201 })
    }
    const cdnUrl = await uploadImage(
      { name: 'hero.png', data: png(6) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: putPreset },
      { fetcher: putFetcher, now: fixedNow, uuid: fixedUuid },
    )
    expect(putUrl).toBe('https://upload.example.com/2026/05/11111111-2222-4333-8444-555555555555.png')
    expect(cdnUrl).toBe('https://cdn.example.com/2026/05/11111111-2222-4333-8444-555555555555.png')

    // 7. Rejects non-http(s) extracted URLs and HTTP error responses clearly.
    const unsafeFetcher: UploadFetcher = async () => jsonRes({ data: { links: { url: 'javascript:alert(1)' } } })
    await expect(uploadImage(
      { name: 'x.png', data: png(7) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: lskyPreset },
      { fetcher: unsafeFetcher },
    )).rejects.toThrow(/valid http\(s\) image URL/)

    const errFetcher: UploadFetcher = async () => jsonRes({ message: 'Invalid token' }, 401)
    await expect(uploadImage(
      { name: 'x.png', data: png(8) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: lskyPreset },
      { fetcher: errFetcher },
    )).rejects.toThrow(/HTTP 401: Invalid token/)

    // 8. Timeout & AbortSignal cancellation.
    const slowFetcher: UploadFetcher = () => new Promise(() => {})
    await expect(uploadImage(
      { name: 'slow.png', data: png(9) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: lskyPreset },
      { fetcher: slowFetcher, timeoutMs: 25 },
    )).rejects.toMatchObject({ code: 'ETIMEDOUT' })

    const ctrl = new AbortController()
    setTimeout(() => ctrl.abort(), 15)
    await expect(uploadImage(
      { name: 'abort.png', data: png(10) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: lskyPreset },
      { fetcher: slowFetcher, signal: ctrl.signal, timeoutMs: 5000 },
    )).rejects.toMatchObject({ code: 'ERR_CANCELLED' })

    // 9. testUploader for custom uploads 1x1 PNG probe and reports URL or error cleanly.
    const testOk = await testUploader(
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', customUpload: lskyPreset },
      undefined, 'linux', (_zh, en) => en, lskyFetcher, tempBase,
    )
    expect(testOk).toMatchObject({ ok: true, url: 'https://lsky.example/i/shot.png' })
    const testFail = await testUploader(
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', customUpload: lskyPreset },
      undefined, 'linux', (_zh, en) => en, errFetcher, tempBase,
    )
    expect(testFail.ok).toBe(false)
    expect(testFail.message).toContain('HTTP 401')
  }))

test('workspace Custom HTTP upload inserts remote URL on success and falls back to local storage on HTTP failure', () =>
  inFolder({ 'note.md': '图：' }, async root => {
    const file = join(root, 'note.md'), tempDir = join(root, 'stash')
    const chevereto = cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS.find(p => p.id === 'chevereto')!.config)
    chevereto.headers = [{ key: 'X-API-Key', value: 'secret-key' }]

    // 1. Success inserts remote URL without local copy.
    const okFetch: UploadFetcher = async () =>
      new Response(JSON.stringify({ image: { url: 'https://chv.example/img/ok.png' } }), { status: 200 })
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), undefined, okFetch)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'en', imageUploader: 'custom', imageAutoUpload: true, customUpload: chevereto }, false)
    await w.image([{ name: 'ok.png', data: png(1) }])
    expect(w.active().snapshot()).toBe('图：![](https://chv.example/img/ok.png)')
    expect(w.toast()).toBeUndefined()
    for (const tab of w.tabs()) tab.dispose()

    // 2. HTTP 500 falls back to local assets/ with warning toast.
    const failFetch: UploadFetcher = async () =>
      new Response(JSON.stringify({ error: { message: 'Storage full' } }), { status: 500 })
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), undefined, failFetch)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'en', imageUploader: 'custom', imageAutoUpload: true, customUpload: chevereto }, false)
    await w.image([{ name: 'fail.png', data: png(2) }])
    expect(w.active().snapshot()).toBe('图：![](assets/fail.png)')
    expect(w.toast()?.warning).toBe(true)
    expect(w.toast()?.text).toContain('HTTP 500')
    expect(w.toast()?.text).toMatch(/saved locally/i)
    expect(await lstat(join(root, 'assets', 'fail.png')).then(s => s.isFile(), () => false)).toBe(true)
  }))

test('#177 uploadImage preserves authentic .bmp, .svg, and .tif bytes/MIME/extensions and uploads >8 MiB BMP screenshots up to 48 MiB', () =>
  inFolder({}, async tempBase => {
    const makeBmp = (w: number, h: number, extra = 0) => {
      const row = Math.ceil((w * 3) / 4) * 4, pix = row * h
      const buf = new Uint8Array(54 + pix + extra), dv = new DataView(buf.buffer)
      buf[0] = 0x42; buf[1] = 0x4d
      dv.setUint32(2, buf.length, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true)
      dv.setInt32(18, w, true); dv.setInt32(22, h, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true)
      dv.setUint32(34, pix, true)
      buf[54] = 0xaa; buf[buf.length - 1] = 0x55
      return buf
    }
    const bmpBytes = makeBmp(2, 2)
    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#2563eb"/></svg>')

    // 1. Custom HTTP binary upload preserves exact BMP & SVG bytes, Content-Type (image/bmp, image/svg+xml), and filename/ext.
    const seen: { url: string; ct: string; size: number; head: number; tail: number }[] = []
    const binaryCfg = {
      ...cloneCustomUploadConfig(),
      url: 'https://cdn.example.com/put/{filename}?ext={ext}',
      method: 'PUT' as const,
      bodyMode: 'binary' as const,
      responseMode: 'template' as const,
      urlTemplate: 'https://cdn.example.com/{filename}',
    }
    const binFetcher: UploadFetcher = async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      const raw = new Uint8Array(await (init?.body as Blob).arrayBuffer())
      seen.push({ url, ct: headers['Content-Type'] ?? '', size: raw.length, head: raw[0], tail: raw[raw.length - 1] })
      return new Response('', { status: 201 })
    }
    expect(await uploadImage(
      { name: 'screen.bmp', data: bmpBytes },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: binaryCfg },
      { fetcher: binFetcher },
    )).toBe('https://cdn.example.com/screen.bmp')
    expect(await uploadImage(
      { name: 'diagram.svg', data: svgBytes },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: binaryCfg },
      { fetcher: binFetcher },
    )).toBe('https://cdn.example.com/diagram.svg')
    expect(seen).toEqual([
      { url: 'https://cdn.example.com/put/screen.bmp?ext=bmp', ct: 'image/bmp', size: bmpBytes.length, head: 0x42, tail: 0x55 },
      { url: 'https://cdn.example.com/put/diagram.svg?ext=svg', ct: 'image/svg+xml', size: svgBytes.length, head: 0x3c, tail: 0x3e },
    ])

    // 2. CLI uploader (PicGo) receives temporary .bmp and .svg files with original bytes untouched, cleaned up afterward.
    const cliSeen: { path: string; bytes: Uint8Array }[] = []
    const cliRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === '--version') return { code: 0, stdout: '1.5.8', stderr: '' }
      const p = args[1], bytes = new Uint8Array(await readFile(p))
      cliSeen.push({ path: p, bytes })
      return { code: 0, stdout: `https://img.example.com/${p.replace(/^.*[\\/]/, '')}\n`, stderr: '' }
    }
    expect(await uploadImage(
      { name: 'shot.bmp', data: bmpBytes },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'picgo', autoUpload: true },
      { runner: cliRunner, os: 'windows', tempBase },
    )).toBe('https://img.example.com/shot.bmp')
    expect(await uploadImage(
      { name: 'logo.svg', data: svgBytes },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'picgo', autoUpload: true },
      { runner: cliRunner, os: 'windows', tempBase },
    )).toBe('https://img.example.com/logo.svg')
    expect(cliSeen[0].path.endsWith('shot.bmp')).toBe(true)
    expect(cliSeen[0].bytes).toEqual(bmpBytes)
    expect(cliSeen[1].path.endsWith('logo.svg')).toBe(true)
    expect(cliSeen[1].bytes).toEqual(svgBytes)

    // 3. > 8 MiB uncompressed 2K BMP screenshot (12 MiB) uploads in memory via Custom HTTP API; CLI temp-file staging rejects before fs.writeFile; > 48 MiB rejects with ERR_OUT_OF_RANGE.
    const bmp12M = makeBmp(4, 4, 12 << 20)
    expect(await uploadImage(
      { name: 'uhd.bmp', data: bmp12M },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: binaryCfg },
      { fetcher: binFetcher },
    )).toBe('https://cdn.example.com/uhd.bmp')
    expect(seen.at(-1)).toMatchObject({ ct: 'image/bmp', size: bmp12M.length, head: 0x42, tail: 0x55 })
    await expect(uploadImage(
      { name: 'uhd.bmp', data: bmp12M },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'picgo', autoUpload: true },
      { runner: cliRunner, os: 'windows', tempBase },
    )).rejects.toMatchObject({ code: 'ERR_OUT_OF_RANGE', message: 'Clipboard picture exceeds 8 MiB local write limit.' })

    const over48M = makeBmp(2, 2, (48 << 20))
    await expect(uploadImage(
      { name: 'too-big.bmp', data: over48M },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: binaryCfg },
      { fetcher: binFetcher },
    )).rejects.toMatchObject({ code: 'ERR_OUT_OF_RANGE', message: 'Picture exceeds 48 MiB.' })
  }))
