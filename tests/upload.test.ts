import { randomUUID } from 'crypto'
import { lstat, readFile, readdir, writeFile } from 'fs/promises'
import { join, resolve } from 'path'
import process from 'process'
import { pathToFileURL } from 'url'
import { gzipSync } from 'zlib'
import { Storage } from 'nsh'
import { setTextSelection } from 'nsh/base'
import { afterEach, expect, test } from 'nsh/test'
import project from '../nsh.json'
import { configure, exportPreferencesJson, loadPreferences, parsePreferencesJson, prefs } from '../src/commands'
import { removeRecovery, stashImage } from '../src/disk'
import { EXTERNAL_EXECUTE } from '../src/external'
import { logPath, setLogging } from '../src/log'
import { SECRET_MASK, SECRET_SLOT_PREFIX, VAULT_DIR_NAME, VAULT_FILE_NAME, configureSecretsForTest,
  createOsKeyringAdapter, decryptVaultBytes, deleteSecret, flushPendingSecrets, isSecretSlotRef, resolveSecret,
  saveSecret, secretBackendOf, vaultDirPath, vaultFilePath, type NativeSecretAdapter } from '../src/secrets'
import { CUSTOM_UPLOAD_DEFAULTS, IMAGE_UPLOAD_DEFAULTS, UPLOAD_EXECUTE, UPLOAD_HTTP_PRESETS, applyUrlPrefix,
  buildPailDest, bytesToBase64, cleanPailAccount, cleanPailBucket, cleanPailPrefix, clearUploadProbeCache,
  cloneCustomUploadConfig, extractJsonPath, isSensitiveField, isValidPailBucket, parsePailCpOutput, parsePailUrlOutput,
  probeUploader, redactSensitiveUrl, redactUploadSecrets, sanitizeUploadPrefs, testUploader,
  uploadConfigOf, uploadImage, validateCustomUploadConfig, validateImageUrl,
  type UploadFetcher, type UploadRunner } from '../src/upload'
import { createWorkspace, type Workspace } from '../src/workspace'
import { inFolder, launch, makeIsoImage, makeJpeg, solidApng, solidIco, solidPng } from './kit'

const png = (byte: number) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, byte])

let w: Workspace | undefined
afterEach(async () => {
  for (const tab of w?.tabs() ?? []) {
    tab.dispose()
    await removeRecovery(tab.id)
  }
  w = undefined
  clearUploadProbeCache()
  await setLogging(false)
  configureSecretsForTest({ adapter: undefined, vaultDir: undefined, disableNativeSeal: false, resetMemory: true })
  loadPreferences(null)
  await Storage.removeItem('preferences')
})

test('nsh.json and verifyPackage allowlist retain only pandoc/weavon/pail, exclude picgo/piclist, and limit network.http to GET/POST/PUT', async () => {
  expect(project.capabilities.process.execute).toEqual([...EXTERNAL_EXECUTE, ...UPLOAD_EXECUTE])
  expect(UPLOAD_EXECUTE).toEqual(['pail', '/opt/homebrew/bin/pail', '/usr/local/bin/pail'])
  for (const removed of ['picgo', 'piclist', '/opt/homebrew/bin/picgo', '/usr/local/bin/picgo',
    '/opt/homebrew/bin/piclist', '/usr/local/bin/piclist']) {
    expect(project.capabilities.process.execute).not.toContain(removed)
  }
  expect(project.capabilities.process.execute.every(cmd => !/[*?]/.test(cmd) && !/(?:^|\/)(?:sh|bash|zsh|cmd|powershell)$/i.test(cmd)))
    .toBe(true)
  expect(project.capabilities.network.http).toEqual([{ host: '*', methods: ['GET', 'POST', 'PUT'], schemes: ['http', 'https'] }])
  const nshScript = await readFile(resolve('scripts/nsh.mjs'), 'utf8')
  for (const entry of UPLOAD_EXECUTE) expect(nshScript).toContain(`'${entry}'`)
  expect(nshScript).not.toContain("'picgo'")
  expect(nshScript).not.toContain("'piclist'")
  expect(nshScript).toContain("methods: ['GET', 'POST', 'PUT']")
})

test('upload preferences migrate legacy picgo/piclist to PicGo Server preset, migrate v0.2.10 plaintext secrets to opaque slots, and keep backups secret-free', async () => {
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
    customUpload: { ...CUSTOM_UPLOAD_DEFAULTS },
  })

  // Legacy `'picgo'` and `'piclist'` preferences migrate cleanly to `'custom'` with the PicGo / PicList Server preset.
  for (const legacy of ['picgo', 'piclist']) {
    loadPreferences(JSON.stringify({ imageUploader: legacy, imageAutoUpload: true, pailBucket: 'kept-bucket' }))
    expect(prefs().imageUploader).toBe('custom')
    expect(prefs().imageAutoUpload).toBe(true)
    expect(prefs().pailBucket).toBe('kept-bucket')
    expect(prefs().customUpload).toMatchObject({
      preset: 'picgo-server',
      url: 'http://127.0.0.1:36677/upload',
      method: 'POST',
      bodyMode: 'json',
      jsonTemplate: '{"list":["{path}"]}',
      responseMode: 'json',
      responsePath: 'result[0]',
    })
  }
  // Custom PicGo Server port is preserved during legacy migration.
  loadPreferences(JSON.stringify({
    imageUploader: 'piclist',
    customUpload: {
      ...cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS.find(p => p.id === 'picgo-server')!.config),
      url: 'http://127.0.0.1:36678/upload',
    },
  }))
  expect(prefs().imageUploader).toBe('custom')
  expect(prefs().customUpload.url).toBe('http://127.0.0.1:36678/upload')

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

  // v0.2.10 plaintext sensitive headers & form fields migrate out of `storage.json` into the secret store on load.
  loadPreferences(JSON.stringify({
    imageUploader: 'custom',
    imageAutoUpload: true,
    pailBucket: 'legacy-bucket',
    pailPrefix: 'img/2026',
    pailAccount: 'r2',
    pailUrlKind: 'cdn',
    pailConflict: 'rename',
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
  }))
  await flushPendingSecrets()

  const authRef = prefs().customUpload.headers[0].value
  const apiKeyRef = prefs().customUpload.headers[1].value
  const formTokRef = prefs().customUpload.formFields[0].value
  expect(isSecretSlotRef(authRef)).toBe(true)
  expect(isSecretSlotRef(apiKeyRef)).toBe(true)
  expect(isSecretSlotRef(formTokRef)).toBe(true)
  expect(prefs().customUpload.headers[2]).toEqual({ key: 'Accept', value: 'application/json' })
  expect(prefs().customUpload.formFields[1]).toEqual({ key: 'album_id', value: '42' })
  expect(await resolveSecret(authRef)).toBe('Bearer secret-jwt-123')
  expect(await resolveSecret(apiKeyRef)).toBe('api-key-999')
  expect(await resolveSecret(formTokRef)).toBe('form-secret-456')

  // Persisted `storage.json` (`preferences` key) holds only opaque slot refs and zero plaintext secrets.
  const persistedRaw = (await Storage.getItem('preferences')) ?? ''
  expect(persistedRaw).toContain(authRef)
  expect(persistedRaw).not.toContain('secret-jwt-123')
  expect(persistedRaw).not.toContain('api-key-999')
  expect(persistedRaw).not.toContain('form-secret-456')

  // Switching across Off, Pail, and Custom API preserves both providers' settings and secret slot references.
  for (const next of ['none', 'pail', 'custom'] as const) {
    configure({ imageUploader: next }, false)
    expect(prefs().pailBucket).toBe('legacy-bucket')
    expect(prefs().pailPrefix).toBe('img/2026')
    expect(prefs().customUpload.headers[0].value).toBe(authRef)
    expect(prefs().customUpload.formFields[0].value).toBe(formTokRef)
  }

  // Backup JSON redacts sensitive headers, form fields, opaque slot refs, sensitive URL query params & userinfo.
  expect([isSensitiveField('Authorization'), isSensitiveField('X-API-Key'), isSensitiveField('my_token'),
    isSensitiveField('client_secret'), isSensitiveField('Password'), isSensitiveField('Accept'), isSensitiveField('album_id')])
    .toEqual([true, true, true, true, true, false, false])
  expect(redactSensitiveUrl('https://alice:pw@img.example.com/u?token=abc&api_key=xyz&format=json#h'))
    .toBe('https://img.example.com/u?token=&api_key=&format=json#h')

  const exported = exportPreferencesJson()
  expect(exported).not.toContain('secret-jwt-123')
  expect(exported).not.toContain('api-key-999')
  expect(exported).not.toContain('form-secret-456')
  expect(exported).not.toContain(SECRET_SLOT_PREFIX)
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
  // Foreign slot references inside an imported backup JSON are stripped to empty strings.
  const forged = exported.replace('"value": ""', `"value": "${authRef}"`)
  expect(parsePreferencesJson(forged).customUpload?.headers[0].value).toBe('')
  expect(redactUploadSecrets(prefs().customUpload).headers[2]).toEqual({ key: 'Accept', value: 'application/json' })
})

test('native OS credential adapter, AES-256-GCM secrets.enc vault fallback, tamper rejection, and log redaction work end-to-end', () =>
  inFolder({}, async root => {
    const vaultDir = join(root, 'userdata')

    // 1. Verify real native Rust `typedown-secrets` OS keyring module on Windows & macOS (with safe fallback if locked).
    if (process.platform === 'windows' || process.platform === 'macos') {
      const testService = `com.packr2.typedown.test.${randomUUID()}`
      const osAdapter = await createOsKeyringAdapter(testService)
      expect(osAdapter).not.toBeNull()
      expect(osAdapter!.backend).toBe(process.platform === 'windows' ? 'credential-manager' : 'keychain')
      const slot = '0123456789abcdef0123456789abcdef'
      try {
        await osAdapter!.set(slot, 'native-secret-v1')
        expect(await osAdapter!.get(slot)).toBe('native-secret-v1')
        await osAdapter!.set(slot, 'native-secret-v2')
        expect(await osAdapter!.get(slot)).toBe('native-secret-v2')
        await osAdapter!.delete(slot)
        expect(await osAdapter!.get(slot)).toBeNull()
      } catch (e) {
        // Headless macOS CI runners with a locked or missing default keychain reject fast without blocking on GUI
        // prompts (`-25308` locked, `-25293` auth, `-25291` unavailable); `errSecParam (-50)` must never occur.
        if (process.platform !== 'macos') throw e
        const msg = String(e)
        expect(msg).not.toContain('-50')
        expect(msg).toMatch(/-(?:25308|25293|25291)\b/)
      } finally {
        try { await osAdapter?.delete(slot) } catch { /* Best-effort cleanup. */ }
      }
    }

    // 2. Native keyring adapter succeeds when available, and automatically falls back to AES-256-GCM `secrets.enc` when denied.
    const memoryKeyring = new Map<string, string>()
    let denyKeyring = false
    const mockAdapter: NativeSecretAdapter = {
      backend: 'keychain',
      get: slotId => {
        if (denyKeyring) throw Error('errSecInteractionNotAllowed')
        return memoryKeyring.get(slotId) ?? null
      },
      set: (slotId, secret) => {
        if (denyKeyring) throw Error('errSecInteractionNotAllowed')
        memoryKeyring.set(slotId, secret)
      },
      delete: slotId => {
        if (denyKeyring) throw Error('errSecInteractionNotAllowed')
        memoryKeyring.delete(slotId)
      },
    }
    configureSecretsForTest({ adapter: mockAdapter, vaultDir, resetMemory: true })
    const savedNative = await saveSecret('Bearer keychain-tok-1')
    expect(savedNative.backend).toBe('keychain')
    expect(secretBackendOf(savedNative.ref)).toBe('keychain')
    expect(await resolveSecret(savedNative.ref)).toBe('Bearer keychain-tok-1')
    expect(await lstat(vaultFilePath(vaultDir)).then(() => true, () => false)).toBe(false)

    // Simulate OS keyring becoming unavailable -> automatic fallback to `.vault/secrets.enc` AES-256-GCM encrypted vault.
    denyKeyring = true
    const savedFallback = await saveSecret('Bearer vault-fallback-secret-999')
    expect(savedFallback.backend).toBe('vault')
    expect(secretBackendOf(savedFallback.ref)).toBe('vault')
    expect(await resolveSecret(savedFallback.ref)).toBe('Bearer vault-fallback-secret-999')

    const vaultSubdir = vaultDirPath(vaultDir)
    const vaultFile = vaultFilePath(vaultDir)
    expect(vaultSubdir).toBe(join(vaultDir, VAULT_DIR_NAME))
    expect(vaultFile).toBe(join(vaultDir, VAULT_DIR_NAME, VAULT_FILE_NAME))
    const vaultDirStat = await lstat(vaultSubdir)
    const vaultStat = await lstat(vaultFile)
    expect(vaultDirStat.isDirectory()).toBe(true)
    expect(vaultStat.isFile()).toBe(true)
    if (process.platform !== 'windows') {
      expect(vaultDirStat.mode & 0o777).toBe(0o700)
      if (process.platform === 'macos') expect(vaultStat.mode & 0o777).toBe(0o600)
      else expect(vaultStat.mode & 0o133).toBe(0)
    }
    const rawVault = new Uint8Array(await readFile(vaultFile))
    // Magic header "TDV1" and zero plaintext bytes on disk.
    expect(Array.from(rawVault.slice(0, 4))).toEqual([0x54, 0x44, 0x56, 0x31])
    expect(new TextDecoder('latin1').decode(rawVault)).not.toContain('vault-fallback-secret-999')

    // Tampering with ciphertext or GCM tag fails AEAD authentication cleanly.
    const masterKey = new Uint8Array(await readFile(join(vaultSubdir, 'master.key')))
    const validMap = await decryptVaultBytes(rawVault, masterKey)
    expect(Object.values(validMap)).toEqual(['Bearer vault-fallback-secret-999'])
    const tampered = rawVault.slice()
    tampered[tampered.length - 1] ^= 0xff
    await expect(decryptVaultBytes(tampered, masterKey)).rejects.toThrow()

    // Atomic overwrite and deletion on `secrets.enc`.
    await saveSecret('Bearer vault-overwritten-777', savedFallback.ref)
    expect(await resolveSecret(savedFallback.ref)).toBe('Bearer vault-overwritten-777')
    await deleteSecret(savedFallback.ref)
    expect(await resolveSecret(savedFallback.ref)).toBeNull()
    expect(await lstat(vaultFile).then(() => true, () => false)).toBe(false)

    // 2b. Pure-JS fallback (packaged `--target linux` without `Keyring.seal` linked) isolates `secrets.enc`
    // inside a newly created `0o700` `.vault/` subdirectory even when `${dataDir}` already exists with `0o755`.
    const unlinkedDataDir = join(root, 'linux-packaged-datadir')
    configureSecretsForTest({ adapter: null, vaultDir: unlinkedDataDir, disableNativeSeal: true, resetMemory: true })
    const pureJsSaved = await saveSecret('Bearer pure-js-linux-vault-token')
    expect(pureJsSaved.backend).toBe('vault')
    expect(await resolveSecret(pureJsSaved.ref)).toBe('Bearer pure-js-linux-vault-token')
    const pureJsSubdirStat = await lstat(vaultDirPath(unlinkedDataDir))
    const pureJsFileStat = await lstat(vaultFilePath(unlinkedDataDir))
    expect(pureJsSubdirStat.isDirectory()).toBe(true)
    expect(pureJsFileStat.isFile()).toBe(true)
    if (process.platform !== 'windows') {
      expect(pureJsSubdirStat.mode & 0o777).toBe(0o700)
    }
    configureSecretsForTest({ adapter: mockAdapter, vaultDir, disableNativeSeal: false, resetMemory: true })

    // 3. Diagnostic logs never emit secret values even when echoed by HTTP errors or network exceptions.
    await setLogging(true, vaultDir)
    const secretCfg = cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS[0].config)
    const { ref: logSecretRef } = await saveSecret('Bearer ultra-sensitive-token-xyz')
    secretCfg.url = 'https://img.example.com/upload?api_key=url-secret-123'
    secretCfg.headers = [{ key: 'Authorization', value: logSecretRef }]
    const echoingFetcher: UploadFetcher = async () =>
      new Response(JSON.stringify({ message: 'Rejected token ultra-sensitive-token-xyz' }), { status: 401 })
    await expect(uploadImage(
      { name: 'x.png', data: png(1) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: secretCfg },
      { fetcher: echoingFetcher },
    )).rejects.toThrow(/HTTP 401/)
    await setLogging(false, vaultDir)
    const logContents = await readFile(logPath(vaultDir), 'utf8')
    expect(logContents).not.toContain('ultra-sensitive-token-xyz')
    expect(logContents).not.toContain('url-secret-123')
    expect(logContents).toContain('[REDACTED]')
  }))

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

test('probeUploader and testUploader check macOS Homebrew paths, missing/denied Pail CLI and bucket readiness', async () => {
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

  const winTried: string[] = []
  const missingRunner: UploadRunner = async cmd => {
    winTried.push(cmd)
    throw Object.assign(Error('missing'), { code: 'ENOENT' })
  }
  expect(await probeUploader('pail', missingRunner, 'windows', true)).toEqual({ tool: 'pail', ok: false, reason: 'missing' })
  expect(winTried).toEqual(['pail'])

  const deniedRunner: UploadRunner = async () => { throw Object.assign(Error('denied'), { code: 'ERR_ACCESS_DENIED' }) }
  expect(await probeUploader('pail', deniedRunner, 'linux', true)).toEqual({ tool: 'pail', ok: false, reason: 'denied' })
})

test('uploadImage executes Pail CLI with defaults or custom account/kind/conflict, rejects unsafe URLs, and cleans up temp files', () =>
  inFolder({ 'photo.png': png(7) }, async root => {
    const tempBase = join(root, 'data')
    const calls: { command: string; args: string[] }[] = []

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
    expect(await readdir(join(tempBase, 'temp-upload'))).toEqual([])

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
    expect(await lstat(localFile).then(s => s.isFile(), () => false)).toBe(true)

    const badUrlRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === 'version') return { code: 0, stdout: 'pail 0.9.6', stderr: '' }
      if (args[0] === 'cp') return { code: 0, stdout: JSON.stringify({ type: 'summary', uploaded: 1 }), stderr: '' }
      return { code: 0, stdout: 'javascript:alert(1)\n', stderr: '' }
    }
    await expect(uploadImage(
      { name: 'bad.png', data: png(3) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'pail', pailBucket: 'media', autoUpload: true },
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

    // 2. Opt-in Pail upload succeeds, updates busyTask during upload, clears busyTask after, creates no local copy.
    const okRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === 'version') return { code: 0, stdout: 'pail 0.9.6', stderr: '' }
      if (args[0] === 'cp') {
        const b = w?.busyTask()
        if (b) seenBusy.push({ text: b.text, progress: b.progress, hasCancel: !!b.action })
        return { code: 0, stdout: JSON.stringify({ type: 'summary', uploaded: 1 }), stderr: '' }
      }
      return { code: 0, stdout: 'https://cdn.example.com/u/remote.png\n', stderr: '' }
    }
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), okRunner)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'en', imageUploader: 'pail', pailBucket: 'media', imageAutoUpload: true }, false)
    await w.image([{ name: 'remote.png', data: png(2) }])
    expect(w.active().snapshot()).toBe('图：![](https://cdn.example.com/u/remote.png)')
    expect(w.busyTask()).toBeUndefined()
    expect(w.toast()).toBeUndefined()
    expect(seenBusy.length).toBe(1)
    expect(seenBusy[0]).toMatchObject({ text: 'Uploading image…', hasCancel: true })
    await expect(w.drop([pathToFileURL(join(root, 'fake.png')).href])).rejects.toMatchObject({ code: 'EINVAL' })
    for (const tab of w.tabs()) tab.dispose()

    // 3. CLI timeout falls back to local assets/ without losing the image and warns via toast.
    const timeoutRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === 'version') return { code: 0, stdout: 'pail 0.9.6', stderr: '' }
      throw Object.assign(Error('timed out'), { code: 'ETIMEDOUT' })
    }
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), timeoutRunner)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'en', imageUploader: 'pail', pailBucket: 'media', imageAutoUpload: true }, false)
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
      if (args[0] === 'version') return { code: 0, stdout: 'pail 0.9.6', stderr: '' }
      setTimeout(() => w?.busyTask()?.action?.run(), 10)
      return new Promise(() => {})
    }
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), hangingRunner)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'zh', imageUploader: 'pail', pailBucket: 'media', imageAutoUpload: true }, false)
    await w.image([{ name: 'cancel1.png', data: png(4) }, { name: 'cancel2.png', data: png(5) }])
    expect(w.active().snapshot()).toBe('图：![](assets/cancel1.png)![](assets/cancel2.png)')
    expect(w.busyTask()).toBeUndefined()
    expect(w.toast()).toEqual({ text: '已取消图片上传，已改存到本地', warning: true })
    for (const tab of w.tabs()) tab.dispose()

    // 5. Toggling Reading Mode on while an upload is in flight prevents insertion into the read-only document.
    const readingRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === 'version') return { code: 0, stdout: 'pail 0.9.6', stderr: '' }
      if (args[0] === 'cp') {
        w!.active().fresh.set(false)
        w!.toggleReading()
        return { code: 0, stdout: JSON.stringify({ type: 'summary', uploaded: 1 }), stderr: '' }
      }
      return { code: 0, stdout: 'https://cdn.example.com/u/late.png\n', stderr: '' }
    }
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), readingRunner)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'en', imageUploader: 'pail', pailBucket: 'media', imageAutoUpload: true }, false)
    await w.image([{ name: 'late.png', data: png(6) }])
    expect(w.reading()).toBe(true)
    expect(w.active().snapshot()).toBe('图：')
    expect(w.busyTask()).toBeUndefined()
  }))

test('Preferences → Images supports 3-option segmented bar, legacy PicGo migration, and write-only encrypted secret UX', async () => {
  // 1. Launching with legacy v0.2.10 `picgo` uploader + plaintext token migrates both seamlessly on startup.
  const legacyPrefs = JSON.stringify({
    language: 'en',
    imageUploader: 'picgo',
    imageAutoUpload: true,
  })
  const migratedApp = await launch({ reducedMotion: true, locale: 'en-US', storage: { preferences: legacyPrefs } })
  await migratedApp.press('id:do-settings')
  await migratedApp.waitFor('id:preferences')
  await migratedApp.press('id:prefs-images')
  await migratedApp.waitFor('id:custom-upload-url')
  expect(migratedApp.value('id:custom-upload-url')).toBe('http://127.0.0.1:36677/upload')
  expect(migratedApp.value('id:custom-upload-json-template')).toBe('{"list":["{path}"]}')
  await migratedApp.waitUntil(() => (migratedApp.storage().preferences ?? '').includes('"imageUploader":"custom"'))

  // 2. Full 3-option switcher (`Off | Pail | Custom API`) + write-only secret lifecycle (`Replace`, blank/Escape/Cancel, `Remove`).
  const v0210PlaintextPrefs = JSON.stringify({
    language: 'en',
    imageUploader: 'custom',
    customUpload: {
      ...cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS[0].config),
      headers: [
        { key: 'Authorization', value: 'Bearer initial-v0210-secret' },
        { key: 'Accept', value: 'application/json' },
      ],
    },
  })
  const app = await launch({ reducedMotion: true, locale: 'en-US', storage: { preferences: v0210PlaintextPrefs } })
  await app.waitUntil(() => {
    const stored = app.storage().preferences ?? ''
    return stored.includes(SECRET_SLOT_PREFIX) && !stored.includes('initial-v0210-secret')
  })
  expect(JSON.stringify(app.storage())).not.toContain('initial-v0210-secret')

  await app.press('id:do-settings')
  await app.waitFor('id:preferences')
  expect(app.shows('id:image-upload')).toBe(false)
  await app.press('id:prefs-images')
  await app.waitFor('id:image-upload')
  expect([app.shows('id:image-storage'), app.shows('id:image-remote'), app.shows('id:image-upload')]).toEqual([true, true, true])
  for (const id of ['none', 'pail', 'custom']) {
    expect([id, app.shows('id:image-uploader-' + id)]).toEqual([id, true])
  }
  expect(app.shows('id:image-uploader-picgo')).toBe(false)
  expect(app.shows('id:image-uploader-piclist')).toBe(false)

  // Saved sensitive header renders in locked write-only state (`••••••••••••` + backend badge + `Replace` + `Remove`) with no `Show`/`Hide`.
  await app.waitFor('id:custom-header-locked-0')
  expect(app.shows('id:custom-header-reveal-0')).toBe(false)
  expect(app.shows('id:custom-header-value-0')).toBe(false)
  expect(app.texts('id:custom-header-mask-0')).toEqual([SECRET_MASK])
  expect(app.texts('id:custom-header-backend-0')).toEqual(['Encrypted Vault'])
  expect(app.shows('id:custom-header-replace-0')).toBe(true)
  expect(app.shows('id:custom-header-remove-0')).toBe(true)
  // Non-sensitive header (`Accept`) remains directly editable.
  expect(app.value('id:custom-header-value-1')).toBe('application/json')

  const getStoredAuthRef = () =>
    (JSON.parse(app.storage().preferences ?? '{}').customUpload?.headers?.[0]?.value ?? '') as string
  const initialSlotRef = getStoredAuthRef()
  expect(isSecretSlotRef(initialSlotRef)).toBe(true)

  // Clicking `Replace` opens a blank masked input; submitting blank cancels and preserves the existing secret.
  await app.press('id:custom-header-replace-0')
  await app.waitFor('id:custom-header-value-0')
  expect(app.value('id:custom-header-value-0')).toBe('')
  await app.submit('id:custom-header-value-0')
  await app.waitFor('id:custom-header-locked-0')

  // Clicking `Replace`, typing a draft, and pressing `Escape` cancels replace without closing Preferences or modifying the secret.
  await app.press('id:custom-header-replace-0')
  await app.waitFor('id:custom-header-value-0')
  await app.type('id:custom-header-value-0', 'Bearer accidental-escape-token')
  await app.keyboard.press('escape')
  await app.waitFor('id:custom-header-locked-0')
  expect(app.shows('id:preferences')).toBe(true)
  expect(JSON.stringify(app.storage())).not.toContain('accidental-escape-token')

  // Clicking `Replace`, typing a draft, and clicking `Cancel` also preserves the existing secret unchanged.
  await app.press('id:custom-header-replace-0')
  await app.waitFor('id:custom-header-value-0')
  await app.type('id:custom-header-value-0', 'Bearer accidental-cancel-token')
  await app.press('id:custom-header-cancel-0')
  await app.waitFor('id:custom-header-locked-0')
  expect(JSON.stringify(app.storage())).not.toContain('accidental-cancel-token')

  // Clicking `Replace` and submitting a non-blank value atomically overwrites the secret while keeping storage.json secret-free.
  await app.press('id:custom-header-replace-0')
  await app.waitFor('id:custom-header-value-0')
  await app.type('id:custom-header-value-0', 'Bearer rotated-live-secret-999')
  await app.submit('id:custom-header-value-0')
  await app.waitFor('id:custom-header-locked-0')
  expect(JSON.stringify(app.storage())).not.toContain('rotated-live-secret-999')
  expect(isSecretSlotRef(getStoredAuthRef())).toBe(true)

  // Renaming the header key of a locked secret row to a non-sensitive name never unmasks or reveals the secret.
  await app.clear('id:custom-header-key-0')
  await app.type('id:custom-header-key-0', 'X-Plain-Header')
  await app.submit('id:custom-header-key-0')
  expect(app.shows('id:custom-header-locked-0')).toBe(true)
  expect(app.shows('id:custom-header-value-0')).toBe(false)

  // Pressing `Remove` deletes the row and removes the secret reference from storage.json.
  await app.press('id:custom-header-remove-0')
  await app.waitUntil(() => app.value('id:custom-header-key-0') === 'Accept')
  await app.waitUntil(() => !(app.storage().preferences ?? '').includes(initialSlotRef))

  // Adding a brand-new sensitive header locks cleanly into write-only state upon submit.
  await app.press('id:custom-header-add')
  await app.waitFor('id:custom-header-key-1')
  await app.type('id:custom-header-key-1', 'X-API-Key')
  await app.type('id:custom-header-value-1', 'fresh-api-key-777')
  await app.submit('id:custom-header-value-1')
  await app.waitFor('id:custom-header-locked-1')
  expect(app.shows('id:custom-header-reveal-1')).toBe(false)
  await app.waitUntil(() => (app.storage().preferences ?? '').includes(SECRET_SLOT_PREFIX))
  expect(JSON.stringify(app.storage())).not.toContain('fresh-api-key-777')

  // Switching to Pail, typing draft bucket, toggling auto-upload, and switching across Custom & Off preserves independent state.
  await app.press('id:image-uploader-pail')
  await app.waitFor('id:pail-bucket')
  await app.type('id:pail-bucket', 'draft-bucket')
  await app.press('id:image-auto-upload')
  await app.waitUntil(() => (app.storage().preferences ?? '').includes('"imageAutoUpload":true'))
  expect(app.value('id:pail-bucket')).toBe('draft-bucket')

  await app.press('id:image-uploader-custom')
  await app.waitFor('id:custom-upload-url')
  await app.press('id:custom-preset-worker-put')
  await app.waitFor('id:custom-upload-url-template')
  expect(app.value('id:custom-upload-url-template')).toBe('https://cdn.example.com/{year}/{month}/{uuid}.{ext}')

  await app.press('id:image-uploader-pail')
  await app.waitFor('id:pail-bucket')
  expect(app.value('id:pail-bucket')).toBe('draft-bucket')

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

test('uploadImage Custom HTTP resolves encrypted slot credentials, supports multipart/PUT/JSON/presets, and rejects missing slots safely', () =>
  inFolder({}, async root => {
    const tempBase = join(root, 'data')
    const fixedNow = new Date(2026, 4, 9, 12, 30, 0)
    const fixedUuid = () => '11111111-2222-4333-8444-555555555555'
    const jsonRes = (obj: unknown, status = 200) =>
      new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } })

    // 1. Lsky Pro v2 multipart POST resolving opaque slot reference from secret store.
    let seenReq: { url: string; method?: string; headers?: Record<string, string>; body?: BodyInit | null } | undefined
    const lskyFetcher: UploadFetcher = async (url, init) => {
      seenReq = { url, method: init?.method, headers: init?.headers as Record<string, string>, body: init?.body }
      return jsonRes({ status: true, data: { links: { url: 'https://lsky.example/i/shot.png' } } })
    }
    const { ref: lskySecretRef } = await saveSecret('Bearer tok-1')
    const lskyPreset = cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS.find(p => p.id === 'lsky')!.config)
    lskyPreset.headers = [
      { key: 'Authorization', value: lskySecretRef },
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

    // Missing/deleted slot ref never sends raw `urn:typedown:slot:...` over the network.
    let leakedCall = false
    const missingSlotPreset = cloneCustomUploadConfig(lskyPreset)
    missingSlotPreset.headers = [{ key: 'Authorization', value: `${SECRET_SLOT_PREFIX}ffffffffffffffffffffffffffffffff` }]
    await expect(uploadImage(
      { name: 'shot.png', data: png(1) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: missingSlotPreset },
      { fetcher: async () => { leakedCall = true; return jsonRes({}) }, tempBase },
    )).rejects.toThrow(/Saved credential/)
    expect(leakedCall).toBe(false)

    // 2. EasyImage 2.0 multipart with encrypted form field slot ref + relative path + urlPrefix.
    const { ref: easyTokRef } = await saveSecret('easy-tok')
    const easyPreset = cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS.find(p => p.id === 'easyimage')!.config)
    easyPreset.formFields = [{ key: 'token', value: easyTokRef }]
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
    smmsPreset.headers = [{ key: 'Authorization', value: (await saveSecret('smms-key')).ref }]
    const smmsFetcher: UploadFetcher = async () =>
      jsonRes({ success: false, code: 'image_repeated', images: 'https://s2.loli.net/dup.png' })
    expect(await uploadImage(
      { name: 'dup.png', data: png(3) },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: smmsPreset },
      { fetcher: smmsFetcher },
    )).toBe('https://s2.loli.net/dup.png')

    // 4. PicGo Server JSON `{"list":["{path}"]}` stages temp file, JSON-escapes path, and cleans up.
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
    putPreset.headers = [{ key: 'Authorization', value: (await saveSecret('Bearer cf-tok')).ref }]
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

test('workspace Custom HTTP upload resolves migrated secret slots, inserts remote URL on success, and falls back on HTTP failure', () =>
  inFolder({ 'note.md': '图：' }, async root => {
    const file = join(root, 'note.md'), tempDir = join(root, 'stash')
    const chevereto = cloneCustomUploadConfig(UPLOAD_HTTP_PRESETS.find(p => p.id === 'chevereto')!.config)
    chevereto.headers = [{ key: 'X-API-Key', value: 'secret-key' }]

    let seenApiKey = ''
    const okFetch: UploadFetcher = async (_url, init) => {
      seenApiKey = (init?.headers as Record<string, string>)['X-API-Key']
      return new Response(JSON.stringify({ image: { url: 'https://chv.example/img/ok.png' } }), { status: 200 })
    }
    w = createWorkspace({}, (data, name) => stashImage(data, name, tempDir), undefined, okFetch)
    w.showFolder(root)
    await new Promise(r => setTimeout(r, 20))
    await w.open(file)
    w.active().editor()!.run(setTextSelection(3))
    configure({ language: 'en', imageUploader: 'custom', imageAutoUpload: true, customUpload: chevereto }, false)
    expect(isSecretSlotRef(prefs().customUpload.headers[0].value)).toBe(true)
    await w.image([{ name: 'ok.png', data: png(1) }])
    expect(seenApiKey).toBe('secret-key')
    expect(w.active().snapshot()).toBe('图：![](https://chv.example/img/ok.png)')
    expect(w.toast()).toBeUndefined()
    for (const tab of w.tabs()) tab.dispose()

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

    // 2. CLI uploader (Pail) receives temporary .bmp and .svg files with original bytes untouched, cleaned up afterward.
    const cliSeen: { path: string; bytes: Uint8Array }[] = []
    let lastDest = ''
    const cliRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === 'version') return { code: 0, stdout: 'pail 0.9.6', stderr: '' }
      if (args[0] === 'cp') {
        const p = args.at(-2)!, dest = args.at(-1)!
        lastDest = dest
        const bytes = new Uint8Array(await readFile(p))
        cliSeen.push({ path: p, bytes })
        return { code: 0, stdout: JSON.stringify({ type: 'summary', uploaded: 1 }), stderr: '' }
      }
      return { code: 0, stdout: `https://img.example.com/${lastDest.replace(/^.*\//, '')}\n`, stderr: '' }
    }
    expect(await uploadImage(
      { name: 'shot.bmp', data: bmpBytes },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'pail', pailBucket: 'media', autoUpload: true },
      { runner: cliRunner, os: 'windows', tempBase },
    )).toBe('https://img.example.com/shot.bmp')
    expect(await uploadImage(
      { name: 'logo.svg', data: svgBytes },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'pail', pailBucket: 'media', autoUpload: true },
      { runner: cliRunner, os: 'windows', tempBase },
    )).toBe('https://img.example.com/logo.svg')
    expect(cliSeen[0].path.endsWith('shot.bmp')).toBe(true)
    expect(cliSeen[0].bytes).toEqual(bmpBytes)
    expect(cliSeen[1].path.endsWith('logo.svg')).toBe(true)
    expect(cliSeen[1].bytes).toEqual(svgBytes)

    // 3. > 8 MiB uncompressed 2K BMP screenshot (12 MiB) uploads via both Custom HTTP API and Pail CLI temp staging; > 48 MiB rejects with ERR_OUT_OF_RANGE.
    const bmp12M = makeBmp(4, 4, 12 << 20)
    expect(await uploadImage(
      { name: 'uhd.bmp', data: bmp12M },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: binaryCfg },
      { fetcher: binFetcher },
    )).toBe('https://cdn.example.com/uhd.bmp')
    expect(seen.at(-1)).toMatchObject({ ct: 'image/bmp', size: bmp12M.length, head: 0x42, tail: 0x55 })
    expect(await uploadImage(
      { name: 'uhd.bmp', data: bmp12M },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'pail', pailBucket: 'media', autoUpload: true },
      { runner: cliRunner, os: 'windows', tempBase },
    )).toBe('https://img.example.com/uhd.bmp')
    expect(cliSeen.at(-1)!.bytes.length).toBe(bmp12M.length)
    expect(await readdir(join(tempBase, 'temp-upload'))).toEqual([])

    const over48M = makeBmp(2, 2, (48 << 20))
    await expect(uploadImage(
      { name: 'too-big.bmp', data: over48M },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom', autoUpload: true, customUpload: binaryCfg },
      { fetcher: binFetcher },
    )).rejects.toMatchObject({ code: 'ERR_OUT_OF_RANGE', message: 'Picture exceeds 48 MiB.' })
    await expect(uploadImage(
      { name: 'too-big.bmp', data: over48M },
      { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'pail', pailBucket: 'media', autoUpload: true },
      { runner: cliRunner, os: 'windows', tempBase },
    )).rejects.toMatchObject({ code: 'ERR_OUT_OF_RANGE', message: 'Picture exceeds 48 MiB.' })
  }))

test('#183 uploadImage supports .jfif/.dib/.svgz/.apng/.ico/.avif/.heic/.heif byte-for-byte via Custom HTTP & Pail up to 48 MiB and rejects video/svgz bombs', () =>
  inFolder({}, async tempBase => {
    const jfif = makeJpeg(64, 48)
    const dib = (() => {
      const buf = new Uint8Array(54 + 12), dv = new DataView(buf.buffer)
      buf[0] = 0x42; buf[1] = 0x4d
      dv.setUint32(2, buf.length, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true)
      dv.setInt32(18, 2, true); dv.setInt32(22, 2, true); dv.setUint16(26, 1, true); dv.setUint16(28, 24, true)
      buf[54] = 0x33; buf[buf.length - 1] = 0x77
      return buf
    })()
    const svgz = new Uint8Array(gzipSync(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>')))
    const apng = solidApng(16, 16, 2)
    const ico = solidIco([{ kind: 'dib', w: 32, h: 32 }, { kind: 'png', png: new Uint8Array(solidPng(64, 64)), dirW: 64, dirH: 64 }])
    const avif = makeIsoImage('avif', ['avif', 'mif1'], { width: 800, height: 600 })
    const heic = makeIsoImage('heic', ['mif1', 'heic'], { width: 1200, height: 900, irot: 1 })
    const heif = makeIsoImage('mif1', ['mif1', 'miaf'], { width: 640, height: 480 })
    const bigHeic = makeIsoImage('heic', ['mif1', 'heic'], { width: 4032, height: 3024, extraBytes: 10 << 20 })

    const seen: { url: string; ct: string; bytes: Uint8Array }[] = []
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
      seen.push({ url, ct: headers['Content-Type'] ?? '', bytes: new Uint8Array(await (init?.body as Blob).arrayBuffer()) })
      return new Response('', { status: 201 })
    }
    const cfg = { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'custom' as const, autoUpload: true, customUpload: binaryCfg }

    const cases: [string, Uint8Array, string, string][] = [
      ['photo.jfif', jfif, 'photo.jpg', 'image/jpeg'],
      ['win.dib', dib, 'win.bmp', 'image/bmp'],
      ['chart.svgz', svgz, 'chart.svgz', 'image/svg+xml'],
      ['anim.apng', apng, 'anim.apng', 'image/apng'],
      ['site.ico', ico, 'site.ico', 'image/x-icon'],
      ['banner.avif', avif, 'banner.avif', 'image/avif'],
      ['iphone.heic', heic, 'iphone.heic', 'image/heic'],
      ['still.heif', heif, 'still.heif', 'image/heif'],
    ]
    for (const [name, bytes, outName, mime] of cases) {
      expect(await uploadImage({ name, data: bytes }, cfg, { fetcher: binFetcher })).toBe(`https://cdn.example.com/${outName}`)
      const rec = seen.at(-1)!
      expect([rec.ct, rec.bytes.length]).toEqual([mime, bytes.length])
      expect(rec.bytes).toEqual(bytes)
    }

    // Large > 8 MiB HEIC uploads via Custom HTTP API in memory AND via Pail CLI directly from disk path without temp writeFile.
    expect(await uploadImage({ name: 'big.heic', data: bigHeic }, cfg, { fetcher: binFetcher })).toBe('https://cdn.example.com/big.heic')
    expect(seen.at(-1)!.bytes.length).toBe(bigHeic.length)

    const diskAvif = join(tempBase, 'disk.avif')
    await writeFile(diskAvif, avif)
    const cliSeen: { path: string; dest: string; bytes: Uint8Array }[] = []
    const cliRunner: UploadRunner = async (_cmd, args) => {
      if (args[0] === 'version') return { code: 0, stdout: 'pail 0.9.6', stderr: '' }
      if (args[0] === 'cp') {
        const srcPath = args.at(-2)!, dest = args.at(-1)!
        cliSeen.push({ path: srcPath, dest, bytes: new Uint8Array(await readFile(srcPath)) })
        return { code: 0, stdout: JSON.stringify({ type: 'summary', uploaded: 1 }), stderr: '' }
      }
      return { code: 0, stdout: `https://img.example.com/${cliSeen.at(-1)!.dest.replace(/^.*\//, '')}\n`, stderr: '' }
    }
    const pailCfg = { ...uploadConfigOf(IMAGE_UPLOAD_DEFAULTS), provider: 'pail' as const, pailBucket: 'media', autoUpload: true }
    expect(await uploadImage({ name: '', data: diskAvif }, pailCfg, { runner: cliRunner, os: 'windows', tempBase }))
      .toBe('https://img.example.com/disk.avif')
    expect(await uploadImage({ name: 'anim.apng', data: apng }, pailCfg, { runner: cliRunner, os: 'windows', tempBase }))
      .toBe('https://img.example.com/anim.apng')
    expect(await uploadImage({ name: 'site.ico', data: ico }, pailCfg, { runner: cliRunner, os: 'windows', tempBase }))
      .toBe('https://img.example.com/site.ico')
    expect(cliSeen.map(c => c.dest)).toEqual(['s3://media/disk.avif', 's3://media/anim.apng', 's3://media/site.ico'])
    expect([cliSeen[0].bytes, cliSeen[1].bytes, cliSeen[2].bytes]).toEqual([avif, apng, ico])

    // MP4 video container and > 16 MiB svgz bomb reject with EINVAL before calling fetcher/CLI.
    const mp4 = makeIsoImage('mp42', ['isom', 'mp42', 'hevc'], { width: 1280, height: 720 })
    const svgzBomb = new Uint8Array(gzipSync(new Uint8Array(17 << 20)))
    const countBefore = seen.length
    for (const bad of [mp4, svgzBomb]) {
      await expect(uploadImage({ name: 'bad.heic', data: bad }, cfg, { fetcher: binFetcher }))
        .rejects.toMatchObject({ code: 'EINVAL' })
    }
    expect(seen.length).toBe(countBefore)
  }))
