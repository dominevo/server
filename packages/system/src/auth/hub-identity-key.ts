/**
 * The hub's identity key (D1313): an EC P-256 key that says which hub is answering. It signs hub
 * proofs (`GET /api/hub-proof`) and nothing else: it is no CA, and it signs no session.
 *
 *  - The private half is `secret://system/global/hubIdentityKey` (PKCS#8 PEM) in the keychain, and
 *    nowhere else. What this module hands out can sign with it and cannot show it.
 *  - The public half is `cluster.hubIdentity` in the settings, with the public halves this hub had
 *    before. The key in the keychain wins: the settings are written after it.
 *
 *   keychain      settings      what happens
 *   ------------  ------------  ------------------------------------------------------------
 *   the key       the same key  that key
 *   the key       another/none  that key; the settings are written, another one is retired
 *   `missing`     none          a new key
 *   `missing`     a key         a new key; the old one is retired, and the log says so
 *   the key       unreadable    that key; the settings are written again, and the log says so
 *   `missing`     unreadable    a new key, and the log says that there was one before
 *   no answer     any           no identity: nothing is proved and no key is made
 *
 * Apps keep the fingerprint, so a new key means that every app has to be told again. That is why a
 * key is made ONLY when the keychain answers `missing` and the settings answered too.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  sign,
} from 'node:crypto'
import {
  buildSecretRef,
  errMsg,
  HubKeyIdSchema,
  type KeychainResolveEntry,
  type SecretsAccess,
} from '@dominevo/types'
import { z } from 'zod'

/** `secret://system/global/hubIdentityKey`. */
export const HUB_IDENTITY_KEY_REF: string = buildSecretRef({
  owner: 'system',
  scope: { kind: 'global' },
  fieldPath: 'hubIdentityKey',
})

/** Where the public half is, beside `cluster.meshCa` and `cluster.deviceCa`. */
export const HUB_IDENTITY_SETTINGS_SECTION = 'cluster'
export const HUB_IDENTITY_FIELD = 'hubIdentity'

/** How many earlier keys are remembered. */
const MAX_RETIRED = 16

const RetiredKeySchema = z.object({
  keyId: HubKeyIdSchema,
  publicKeySpki: z.string(),
  retiredAt: z.number(),
})
const HubIdentityRecordSchema = z.object({
  keyId: HubKeyIdSchema,
  publicKeySpki: z.string(),
  createdAt: z.number(),
  retired: z.array(RetiredKeySchema),
})
type HubIdentityRecord = z.infer<typeof HubIdentityRecordSchema>

export interface HubIdentity {
  /** The first 16 hex digits of the fingerprint. */
  readonly keyId: string
  /** SHA-256 of the public key's DER, 64 hex digits: what an app keeps. */
  readonly fingerprint: string
  /** SubjectPublicKeyInfo, DER, base64url. */
  readonly publicKeySpki: string
  /** The ids of the keys this hub had before, oldest first. */
  readonly retired: readonly string[]
  /** ECDSA with SHA-256 over the UTF-8 bytes of `text`: `r || s`, base64url. */
  sign(text: string): string
}

export type HubIdentityState =
  | { readonly state: 'ready'; readonly identity: HubIdentity }
  | { readonly state: 'unavailable'; readonly reason: string }

export interface HubIdentityLogger {
  info(message: string, options?: { meta?: Record<string, unknown> }): void
  warn(message: string, options?: { meta?: Record<string, unknown> }): void
  error(message: string, options?: { meta?: Record<string, unknown> }): void
}

export interface LoadHubIdentityDeps {
  /** A keychain handle acting for owner `system`. */
  readonly secrets: SecretsAccess
  readonly readSection: (section: string) => Promise<Record<string, unknown>>
  readonly writeSection: (section: string, patch: Record<string, unknown>) => Promise<void>
  readonly logger: HubIdentityLogger
  readonly now?: () => number
}

/** `unreadable`: there is a record, so there was a key, and it does not say which. */
type StoredRecord = HubIdentityRecord | 'absent' | 'unreadable'

type RecordRead =
  | { readonly ok: true; readonly record: StoredRecord }
  | { readonly ok: false; readonly reason: string }

const unavailable = (reason: string): HubIdentityState => ({ state: 'unavailable', reason })

/** `null` for anything that is not a P-256 private key. The error is not passed on. */
function parsePrivateKey(pem: string): KeyObject | null {
  try {
    const key = createPrivateKey(pem)
    const isP256 =
      key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
    return isP256 ? key : null
  } catch {
    return null
  }
}

function identityOf(key: KeyObject, retired: readonly string[]): HubIdentity {
  const spki = createPublicKey(key).export({ type: 'spki', format: 'der' })
  const fingerprint = createHash('sha256').update(spki).digest('hex')
  return {
    keyId: fingerprint.slice(0, 16),
    fingerprint,
    publicKeySpki: spki.toString('base64url'),
    retired,
    sign: (text) =>
      sign('sha256', Buffer.from(text, 'utf8'), { key, dsaEncoding: 'ieee-p1363' }).toString(
        'base64url',
      ),
  }
}

async function readRecord(deps: LoadHubIdentityDeps): Promise<RecordRead> {
  try {
    const stored = (await deps.readSection(HUB_IDENTITY_SETTINGS_SECTION))[HUB_IDENTITY_FIELD]
    if (stored === undefined || stored === null) return { ok: true, record: 'absent' }
    const parsed = HubIdentityRecordSchema.safeParse(stored)
    return { ok: true, record: parsed.success ? parsed.data : 'unreadable' }
  } catch (err: unknown) {
    return { ok: false, reason: errMsg(err) }
  }
}

/** The record for `identity`, with the key of `previous` retired when it is another one. */
function nextRecord(
  identity: HubIdentity,
  previous: HubIdentityRecord | null,
  now: number,
): HubIdentityRecord {
  const { keyId, publicKeySpki } = identity
  const retired =
    previous === null
      ? []
      : [
          ...previous.retired,
          { keyId: previous.keyId, publicKeySpki: previous.publicKeySpki, retiredAt: now },
        ]
  return {
    keyId,
    publicKeySpki,
    createdAt: now,
    retired: retired.filter((key) => key.keyId !== keyId).slice(-MAX_RETIRED),
  }
}

/** The identity of `key`, with the settings brought in step. A failed write is made up at the next load. */
async function settle(
  deps: LoadHubIdentityDeps,
  key: KeyObject,
  isNew: boolean,
  stored: StoredRecord,
): Promise<HubIdentity> {
  const identity = identityOf(key, [])
  const previous = typeof stored === 'string' ? null : stored
  if (previous?.keyId === identity.keyId) {
    return { ...identity, retired: previous.retired.map((old) => old.keyId) }
  }
  const record = nextRecord(identity, previous, (deps.now ?? Date.now)())
  if (stored === 'unreadable' && !isNew) {
    deps.logger.warn(
      'Hub identity: the stored public key cannot be read and is written again; earlier keys are not known',
    )
  } else if (stored !== 'absent') {
    deps.logger.warn(
      'The hub has a new identity key: every app must trust this hub again, by signing in',
      { meta: { keyId: identity.keyId, previousKeyId: previous?.keyId ?? 'unreadable' } },
    )
  }
  try {
    await deps.writeSection(HUB_IDENTITY_SETTINGS_SECTION, { [HUB_IDENTITY_FIELD]: record })
  } catch (err: unknown) {
    deps.logger.warn('Hub identity: the public key could not be written to the settings', {
      meta: { error: errMsg(err) },
    })
  }
  return { ...identity, retired: record.retired.map((old) => old.keyId) }
}

async function create(deps: LoadHubIdentityDeps): Promise<HubIdentityState> {
  // Read first: without this answer nobody would know that a key is being replaced.
  const read = await readRecord(deps)
  if (!read.ok) return unavailable(`settings unreadable: ${read.reason}`)
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  try {
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    await deps.secrets.put(HUB_IDENTITY_KEY_REF, pem)
  } catch (err: unknown) {
    return unavailable(`could not store a new key: ${errMsg(err)}`)
  }
  return { state: 'ready', identity: await settle(deps, privateKey, true, read.record) }
}

async function useStored(deps: LoadHubIdentityDeps, pem: string): Promise<HubIdentityState> {
  const key = parsePrivateKey(pem)
  if (key === null) return unavailable('the stored value is not a P-256 key')
  const read = await readRecord(deps)
  if (read.ok) return { state: 'ready', identity: await settle(deps, key, false, read.record) }
  deps.logger.warn('Hub identity: the settings could not be read; earlier keys are not known', {
    meta: { error: read.reason },
  })
  return { state: 'ready', identity: identityOf(key, []) }
}

/** Read the key, or make one when the keychain says that there is none. Never throws. */
export async function loadHubIdentity(deps: LoadHubIdentityDeps): Promise<HubIdentityState> {
  let entry: KeychainResolveEntry | undefined
  try {
    entry = (await deps.secrets.resolve([HUB_IDENTITY_KEY_REF]))[HUB_IDENTITY_KEY_REF]
  } catch (err: unknown) {
    return unavailable(errMsg(err))
  }
  if (entry === undefined) return unavailable('no-answer')
  switch (entry.kind) {
    case 'value':
      return useStored(deps, entry.value)
    case 'missing':
      return create(deps)
    case 'forbidden':
      return unavailable('forbidden')
    case 'unavailable':
      return unavailable(entry.reason)
  }
}

// ── The process slot ────────────────────────────────────────────────────
// Global through a registered symbol, like the session signing key: a second copy of this module
// sees the same identity.

const SLOT = Symbol.for('dominevo.auth.hub-identity')
const NOT_LOADED: HubIdentityState = { state: 'unavailable', reason: 'not-loaded' }

function isState(value: unknown): value is HubIdentityState {
  if (value === null || typeof value !== 'object') return false
  const state: unknown = Reflect.get(value, 'state')
  if (state === 'ready') return typeof Reflect.get(value, 'identity') === 'object'
  return state === 'unavailable' && typeof Reflect.get(value, 'reason') === 'string'
}

export function setProcessHubIdentity(state: HubIdentityState): void {
  Reflect.set(globalThis, SLOT, state)
}

/** Forget the identity (tests). */
export function clearProcessHubIdentity(): void {
  Reflect.deleteProperty(globalThis, SLOT)
}

export function getProcessHubIdentityState(): HubIdentityState {
  const value: unknown = Reflect.get(globalThis, SLOT)
  return isState(value) ? value : NOT_LOADED
}
