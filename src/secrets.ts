import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'fs/promises'
import { homedir } from 'os'
import { dirname, join, normalize } from 'path'
import process from 'process'
import { appInfo, signal } from 'nsh'
import type { KeyringModule } from 'typedown-secrets'

export type SecretBackend = 'credential-manager' | 'keychain' | 'secret-service' | 'vault'

export interface NativeSecretAdapter {
  readonly backend: Exclude<SecretBackend, 'vault'>
  get(slotId: string): Promise<string | null> | string | null
  set(slotId: string, secret: string): Promise<void> | void
  delete(slotId: string): Promise<void> | void
}

export const SECRET_SLOT_PREFIX = 'urn:typedown:slot:'
export const SECRET_MASK = '••••••••••••'
export const VAULT_DIR_NAME = '.vault'
export const VAULT_FILE_NAME = 'secrets.enc'

const APP_SERVICE = 'com.packr2.typedown'
const SLOT_RE = /^urn:typedown:slot:([0-9a-f]{32})$/
const VAULT_MAGIC = Uint8Array.from([0x54, 0x44, 0x56, 0x31]) // "TDV1"
const SALT_LEN = 16
const IV_LEN = 12
const HEADER_LEN = VAULT_MAGIC.length + SALT_LEN + IV_LEN
const MASTER_KEY_LEN = 32
const HKDF_INFO = new TextEncoder().encode('typedown-secrets-vault-v1')
const utf8 = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

export const isSecretSlotRef = (value: unknown): value is string =>
  typeof value === 'string' && SLOT_RE.test(value)

export function slotIdOf(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const m = SLOT_RE.exec(value)
  return m ? m[1] : null
}

// Bare preset scheme placeholders (`Authorization: "Bearer "`) and empty strings carry no secret yet.
export function isUnsetSensitiveValue(key: string, value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return true
  return /^authorization$/i.test(key.trim()) && /^bearer$/i.test(trimmed)
}

export function secretBackendLabel(
  backend: SecretBackend,
  say = (_zh: string, en: string) => en,
): string {
  switch (backend) {
    case 'credential-manager': return say('凭据管理器', 'Credential Manager')
    case 'keychain': return say('系统钥匙串', 'Keychain')
    case 'secret-service': return say('系统密钥环', 'Secret Service')
    case 'vault': return say('加密保险库', 'Encrypted Vault')
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0')
  return out
}

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim()
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length)
  crypto.getRandomValues(out)
  return out
}

const generateSlotId = () => bytesToHex(randomBytes(16))

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

let cachedNativeModule: KeyringModule | null | undefined
async function loadNativeKeyringModule(): Promise<KeyringModule | null> {
  if (cachedNativeModule !== undefined) return cachedNativeModule
  try {
    const mod = await import('typedown-secrets')
    cachedNativeModule = mod?.Keyring ?? null
  } catch {
    cachedNativeModule = null
  }
  return cachedNativeModule
}

// Packaged desktop installs using the standard OS profile data directory use the native OS credential store;
// portable directories, Linux headless WMs, and isolated test hosts keep secrets inside their own `secrets.enc` vault.
function isStandardInstallDataDir(dir: string | null): boolean {
  if (!dir) return false
  const clean = normalize(dir).replace(/[\\/]+$/, '')
  if (!/(?:^|[\\/])com\.packr2\.typedown$/i.test(clean)) return false
  if (process.platform === 'windows') {
    const appData = process.env.APPDATA
    if (!appData) return false
    return clean.toLowerCase().startsWith(normalize(appData).toLowerCase())
  }
  if (process.platform === 'macos') {
    try {
      const support = normalize(join(homedir(), 'Library', 'Application Support'))
      return clean.startsWith(support)
    } catch {
      return false
    }
  }
  return false
}

export async function createOsKeyringAdapter(service = APP_SERVICE): Promise<NativeSecretAdapter | null> {
  const keyring = await loadNativeKeyringModule()
  if (!keyring) return null
  const kind = keyring.backend()
  if (kind !== 'credential-manager' && kind !== 'keychain') return null
  return {
    backend: kind,
    get: slotId => keyring.get(service, slotId),
    set: (slotId, secret) => { keyring.set(service, slotId, secret) },
    delete: slotId => { keyring.remove(service, slotId) },
  }
}

let adapterOverride: NativeSecretAdapter | null | undefined
let defaultOsAdapterPromise: Promise<NativeSecretAdapter | null> | undefined
let vaultDirOverride: string | null | undefined
let disableNativeSealOverride = false

async function resolveActiveAdapter(): Promise<NativeSecretAdapter | null> {
  if (adapterOverride !== undefined) return adapterOverride
  if (appInfo().development || !isStandardInstallDataDir(process.dataDir)) return null
  defaultOsAdapterPromise ??= createOsKeyringAdapter(APP_SERVICE)
  return defaultOsAdapterPromise
}

function activeVaultDir(): string | null {
  return vaultDirOverride !== undefined ? vaultDirOverride : process.dataDir
}

export const vaultDirPath = (base = activeVaultDir()): string =>
  base ? join(base, VAULT_DIR_NAME) : ''

export const vaultFilePath = (base = activeVaultDir()): string =>
  base ? join(base, VAULT_DIR_NAME, VAULT_FILE_NAME) : ''

const slotBackends = signal<Record<string, SecretBackend>>({})
const probedSlots = new Set<string>()
const pendingSecrets = new Map<string, string>()
let pendingQueue: Promise<void> = Promise.resolve()

function recordBackend(slotId: string, backend: SecretBackend) {
  probedSlots.add(slotId)
  if (slotBackends()[slotId] === backend) return
  slotBackends.update(prev => ({ ...prev, [slotId]: backend }))
}

function clearRecordedBackend(slotId: string) {
  probedSlots.delete(slotId)
  if (!(slotId in slotBackends())) return
  slotBackends.update(prev => {
    const next = { ...prev }
    delete next[slotId]
    return next
  })
}

export function defaultSecretBackend(): SecretBackend {
  if (adapterOverride !== undefined) return adapterOverride ? adapterOverride.backend : 'vault'
  if (!appInfo().development && isStandardInstallDataDir(process.dataDir)) {
    if (process.platform === 'windows') return 'credential-manager'
    if (process.platform === 'macos') return 'keychain'
  }
  return 'vault'
}

export function secretBackendOf(refOrSlot: string): SecretBackend {
  const slotId = slotIdOf(refOrSlot) ?? refOrSlot
  const known = slotBackends()[slotId]
  if (known) return known
  if (slotId && /^[0-9a-f]{32}$/.test(slotId) && !probedSlots.has(slotId)) {
    probedSlots.add(slotId)
    void probeSecretBackend(slotId)
  }
  return defaultSecretBackend()
}

async function probeSecretBackend(slotId: string): Promise<SecretBackend> {
  const adapter = await resolveActiveAdapter()
  if (adapter) {
    try {
      const val = await adapter.get(slotId)
      if (val !== null) {
        recordBackend(slotId, adapter.backend)
        return adapter.backend
      }
    } catch { /* Fall through to encrypted vault check. */ }
  }
  const inVault = await readVaultSecret(slotId).catch(() => null)
  if (inVault !== null) {
    recordBackend(slotId, 'vault')
    return 'vault'
  }
  const fallback = adapter ? adapter.backend : 'vault'
  recordBackend(slotId, fallback)
  return fallback
}

// Ephemeral in-memory encrypted vault fallback used only when no `baseDir` is available (`baseDir === null`),
// never touching `Storage` / `storage.json`. Desktop hosts and headless `nsh test` (NSH 0.12.0+) provide a directory.
let memoryMasterKey: Uint8Array | null = null
let memoryVaultBlob: Uint8Array | null = null

async function sealFile(filePath: string, bytes: Uint8Array): Promise<void> {
  const keyring = disableNativeSealOverride ? null : await loadNativeKeyringModule()
  if (keyring) {
    keyring.seal(filePath, bytesToHex(bytes))
    return
  }
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const tmp = join(dir, `.secrets-${bytesToHex(randomBytes(6))}.tmp`)
  try {
    await writeFile(tmp, bytes)
    await rename(tmp, filePath)
  } catch (e) {
    await unlink(tmp).catch(() => {})
    throw e
  }
}

async function loadOrCreateMasterKey(baseDir: string | null): Promise<Uint8Array> {
  if (!baseDir) {
    memoryMasterKey ??= randomBytes(MASTER_KEY_LEN)
    return memoryMasterKey
  }
  const keyDir = vaultDirPath(baseDir)
  const keyFile = join(keyDir, 'master.key')
  try {
    const raw = await readFile(keyFile)
    if (raw.byteLength === MASTER_KEY_LEN) return new Uint8Array(raw)
    const asHex = hexToBytes(new TextDecoder().decode(raw))
    if (asHex && asHex.byteLength === MASTER_KEY_LEN) return asHex
  } catch (e) {
    if ((e as { code?: string } | null)?.code !== 'ENOENT') throw e
  }
  await mkdir(keyDir, { recursive: true, mode: 0o700 })
  const fresh = randomBytes(MASTER_KEY_LEN)
  await sealFile(keyFile, fresh)
  return fresh
}

async function deriveVaultKey(masterKey: Uint8Array, salt: Uint8Array) {
  const hkdfKey = await crypto.subtle.importKey(
    'raw',
    toBuffer(masterKey),
    'HKDF',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toBuffer(salt),
      info: toBuffer(HKDF_INFO),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptVaultBytes(
  entries: Record<string, string>,
  masterKey: Uint8Array,
): Promise<Uint8Array> {
  const salt = randomBytes(SALT_LEN)
  const iv = randomBytes(IV_LEN)
  const aad = new Uint8Array(VAULT_MAGIC.length + SALT_LEN)
  aad.set(VAULT_MAGIC, 0)
  aad.set(salt, VAULT_MAGIC.length)
  const key = await deriveVaultKey(masterKey, salt)
  const plaintext = utf8.encode(JSON.stringify({ v: 1, entries }))
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toBuffer(iv), additionalData: toBuffer(aad), tagLength: 128 },
    key,
    toBuffer(plaintext),
  ))
  const out = new Uint8Array(HEADER_LEN + ciphertext.length)
  out.set(VAULT_MAGIC, 0)
  out.set(salt, VAULT_MAGIC.length)
  out.set(iv, VAULT_MAGIC.length + SALT_LEN)
  out.set(ciphertext, HEADER_LEN)
  return out
}

export async function decryptVaultBytes(
  blob: Uint8Array,
  masterKey: Uint8Array,
): Promise<Record<string, string>> {
  if (blob.byteLength < HEADER_LEN + 16) throw Error('Invalid encrypted secrets vault.')
  for (let i = 0; i < VAULT_MAGIC.length; i++) {
    if (blob[i] !== VAULT_MAGIC[i]) throw Error('Unrecognized encrypted secrets vault header.')
  }
  const salt = blob.subarray(VAULT_MAGIC.length, VAULT_MAGIC.length + SALT_LEN)
  const iv = blob.subarray(VAULT_MAGIC.length + SALT_LEN, HEADER_LEN)
  const aad = blob.subarray(0, VAULT_MAGIC.length + SALT_LEN)
  const ciphertext = blob.subarray(HEADER_LEN)
  const key = await deriveVaultKey(masterKey, salt)
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toBuffer(iv), additionalData: toBuffer(aad), tagLength: 128 },
    key,
    toBuffer(ciphertext),
  )
  const parsed = JSON.parse(decoder.decode(new Uint8Array(decrypted))) as { entries?: unknown }
  const out: Record<string, string> = {}
  if (parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object') {
    for (const [k, v] of Object.entries(parsed.entries as Record<string, unknown>)) {
      if (/^[0-9a-f]{32}$/.test(k) && typeof v === 'string') out[k] = v
    }
  }
  return out
}

let vaultMutex: Promise<void> = Promise.resolve()
function withVaultLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = vaultMutex.then(fn, fn)
  vaultMutex = next.then(() => {}, () => {})
  return next
}

async function readVaultMapUnlocked(baseDir: string | null): Promise<Record<string, string>> {
  let blob: Uint8Array | null = null
  if (!baseDir) {
    blob = memoryVaultBlob
  } else {
    let file = vaultFilePath(baseDir)
    let existsOnDisk = await lstat(file).then(s => s.isFile(), () => false)
    if (!existsOnDisk) {
      const legacy = join(baseDir, VAULT_FILE_NAME)
      existsOnDisk = await lstat(legacy).then(s => s.isFile(), () => false)
      if (!existsOnDisk) return {}
      file = legacy
    }
    blob = new Uint8Array(await readFile(file))
  }
  if (!blob) return {}
  const masterKey = await loadOrCreateMasterKey(baseDir)
  return decryptVaultBytes(blob, masterKey)
}

async function writeVaultMapUnlocked(baseDir: string | null, entries: Record<string, string>): Promise<void> {
  const keys = Object.keys(entries)
  if (!baseDir) {
    if (!keys.length) {
      memoryVaultBlob = null
      return
    }
    const masterKey = await loadOrCreateMasterKey(null)
    memoryVaultBlob = await encryptVaultBytes(entries, masterKey)
    return
  }
  const file = vaultFilePath(baseDir)
  const legacy = join(baseDir, VAULT_FILE_NAME)
  if (!keys.length) {
    await unlink(file).catch(() => {})
    await unlink(legacy).catch(() => {})
    return
  }
  const masterKey = await loadOrCreateMasterKey(baseDir)
  const encrypted = await encryptVaultBytes(entries, masterKey)
  await sealFile(file, encrypted)
  await unlink(legacy).catch(() => {})
}

async function readVaultSecret(slotId: string): Promise<string | null> {
  const baseDir = activeVaultDir()
  return withVaultLock(async () => {
    const entries = await readVaultMapUnlocked(baseDir)
    return Object.prototype.hasOwnProperty.call(entries, slotId) ? entries[slotId] : null
  })
}

async function writeVaultSecret(slotId: string, secret: string): Promise<void> {
  const baseDir = activeVaultDir()
  await withVaultLock(async () => {
    let entries: Record<string, string> = {}
    try {
      entries = await readVaultMapUnlocked(baseDir)
    } catch {
      entries = {}
    }
    entries[slotId] = secret
    await writeVaultMapUnlocked(baseDir, entries)
  })
}

async function deleteVaultSecret(slotId: string): Promise<void> {
  const baseDir = activeVaultDir()
  await withVaultLock(async () => {
    let entries: Record<string, string>
    try {
      entries = await readVaultMapUnlocked(baseDir)
    } catch {
      return
    }
    if (!Object.prototype.hasOwnProperty.call(entries, slotId)) return
    delete entries[slotId]
    await writeVaultMapUnlocked(baseDir, entries)
  })
}

async function persistSlotSecret(slotId: string, secret: string): Promise<SecretBackend> {
  const adapter = await resolveActiveAdapter()
  if (adapter) {
    try {
      await adapter.set(slotId, secret)
      await deleteVaultSecret(slotId).catch(() => {})
      recordBackend(slotId, adapter.backend)
      return adapter.backend
    } catch {
      // Fall back seamlessly to the isolated AES-256-GCM `secrets.enc` vault when OS keyring is locked or unavailable.
    }
  }
  await writeVaultSecret(slotId, secret)
  if (adapter) {
    try { await adapter.delete(slotId) } catch { /* Ignore cleanup failure on unavailable keyring. */ }
  }
  recordBackend(slotId, 'vault')
  return 'vault'
}

function enqueuePersist(slotId: string, secret: string): Promise<SecretBackend> {
  pendingSecrets.set(slotId, secret)
  const run = pendingQueue.then(() => persistSlotSecret(slotId, secret)).finally(() => {
    if (pendingSecrets.get(slotId) === secret) pendingSecrets.delete(slotId)
  })
  pendingQueue = run.then(() => {}, () => {})
  return run
}

// Synchronously allocates (or reuses) an opaque slot reference `urn:typedown:slot:<id>` and stages the secret for
// immediate resolution and asynchronous persistence to the OS credential store or `secrets.enc` vault.
export function stageSecret(secret: string, existingRef?: string): string {
  const slotId = (existingRef && slotIdOf(existingRef)) || generateSlotId()
  recordBackend(slotId, slotBackends()[slotId] ?? defaultSecretBackend())
  void enqueuePersist(slotId, secret)
  return SECRET_SLOT_PREFIX + slotId
}

export async function saveSecret(
  secret: string,
  existingRef?: string,
): Promise<{ ref: string; backend: SecretBackend }> {
  const slotId = (existingRef && slotIdOf(existingRef)) || generateSlotId()
  const backend = await enqueuePersist(slotId, secret)
  return { ref: SECRET_SLOT_PREFIX + slotId, backend }
}

export async function deleteSecret(refOrSlot: string): Promise<void> {
  const slotId = slotIdOf(refOrSlot) ?? (/^[0-9a-f]{32}$/.test(refOrSlot) ? refOrSlot : null)
  if (!slotId) return
  pendingSecrets.delete(slotId)
  clearRecordedBackend(slotId)
  const task = pendingQueue.then(async () => {
    const adapter = await resolveActiveAdapter()
    if (adapter) {
      try { await adapter.delete(slotId) } catch { /* Ignore unavailable keyring. */ }
    }
    await deleteVaultSecret(slotId)
  })
  pendingQueue = task.then(() => {}, () => {})
  await task
}

export async function resolveSecret(value: string): Promise<string | null> {
  const slotId = slotIdOf(value)
  if (!slotId) return value
  const staged = pendingSecrets.get(slotId)
  if (staged !== undefined) return staged
  await pendingQueue
  const adapter = await resolveActiveAdapter()
  if (adapter) {
    try {
      const fromOs = await adapter.get(slotId)
      if (fromOs !== null) {
        recordBackend(slotId, adapter.backend)
        return fromOs
      }
    } catch { /* Fall back to `secrets.enc` vault. */ }
  }
  const fromVault = await readVaultSecret(slotId)
  if (fromVault !== null) {
    recordBackend(slotId, 'vault')
    return fromVault
  }
  return null
}

export const flushPendingSecrets = (): Promise<void> => pendingQueue

export function configureSecretsForTest(options: {
  adapter?: NativeSecretAdapter | null
  vaultDir?: string | null
  disableNativeSeal?: boolean
  resetMemory?: boolean
} = {}) {
  if ('adapter' in options) adapterOverride = options.adapter
  if ('vaultDir' in options) vaultDirOverride = options.vaultDir
  if ('disableNativeSeal' in options) disableNativeSealOverride = !!options.disableNativeSeal
  if (options.resetMemory) {
    pendingSecrets.clear()
    probedSlots.clear()
    slotBackends.set({})
    memoryMasterKey = null
    memoryVaultBlob = null
  }
}
