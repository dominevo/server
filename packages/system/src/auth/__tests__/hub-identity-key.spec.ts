import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { inspect } from 'node:util'
import type { KeychainResolveEntry, SecretsAccess } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  HUB_IDENTITY_KEY_REF,
  type HubIdentity,
  type HubIdentityState,
  loadHubIdentity,
} from '../hub-identity-key.js'
import { makeFakeSecrets } from './fake-secrets.js'

const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })

function harness() {
  const secrets = makeFakeSecrets()
  const cluster: Record<string, unknown> = {}
  const log = logger()
  const failing = { read: false, write: false }
  const load = (handle: SecretsAccess = secrets.handle): Promise<HubIdentityState> =>
    loadHubIdentity({
      secrets: handle,
      readSection: async () => {
        if (failing.read) throw new Error('settings are down')
        return { ...cluster }
      },
      writeSection: async (_section, patch) => {
        if (failing.write) throw new Error('settings are down')
        Object.assign(cluster, patch)
      },
      logger: log,
      now: () => 1_000,
    })
  return { secrets, cluster, log, failing, load }
}

function ready(state: HubIdentityState): HubIdentity {
  if (state.state !== 'ready') throw new Error(`not ready: ${state.reason}`)
  return state.identity
}

/** A keychain that gives one answer and stores nothing. */
function answering(entry: KeychainResolveEntry) {
  const secrets = makeFakeSecrets()
  const put = vi.fn(async () => 1)
  const handle: SecretsAccess = {
    ...secrets.handle,
    put,
    resolve: async (refs) => Object.fromEntries(refs.map((ref) => [ref, entry])),
  }
  return { handle, put }
}

describe('the identity key of the hub (D1313)', () => {
  it('is made when the keychain says that there is none, and is the same at the next load', async () => {
    const h = harness()
    const first = ready(await h.load())
    expect(h.secrets.values.get(HUB_IDENTITY_KEY_REF)).toContain('BEGIN PRIVATE KEY')
    expect(first.fingerprint).toBe(
      createHash('sha256').update(Buffer.from(first.publicKeySpki, 'base64url')).digest('hex'),
    )
    expect(first.keyId).toBe(first.fingerprint.slice(0, 16))
    expect(h.cluster['hubIdentity']).toEqual({
      keyId: first.keyId,
      publicKeySpki: first.publicKeySpki,
      createdAt: 1_000,
      retired: [],
    })

    const second = ready(await h.load())
    expect(second.fingerprint).toBe(first.fingerprint)
    expect(h.secrets.puts()).toBe(1)
  })

  it('signs with r || s, and its public half verifies that text only', async () => {
    const identity = ready(await harness().load())
    const signature = Buffer.from(identity.sign('a text'), 'base64url')
    expect(signature).toHaveLength(64)
    const key = createPublicKey({
      key: Buffer.from(identity.publicKeySpki, 'base64url'),
      type: 'spki',
      format: 'der',
    })
    const holds = (text: string): boolean =>
      verify('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }, signature)
    expect(holds('a text')).toBe(true)
    expect(holds('another text')).toBe(false)
  })

  it.each<KeychainResolveEntry>([
    { kind: 'unavailable', reason: 'wrong-key' },
    { kind: 'forbidden' },
  ])('no key is made when the keychain answers %j', async (entry) => {
    const h = harness()
    const { handle, put } = answering(entry)
    expect((await h.load(handle)).state).toBe('unavailable')
    expect(put).not.toHaveBeenCalled()
    expect(h.cluster).toEqual({})
  })

  it('no key is made when the keychain does not answer', async () => {
    const h = harness()
    const { handle, put } = answering({ kind: 'missing' })
    const silent: SecretsAccess = { ...handle, resolve: async () => ({}) }
    expect((await h.load(silent)).state).toBe('unavailable')
    expect(put).not.toHaveBeenCalled()
  })

  it('no key is made while the settings cannot say whether there was one', async () => {
    const h = harness()
    h.failing.read = true
    expect((await h.load()).state).toBe('unavailable')
    expect(h.secrets.puts()).toBe(0)
  })

  it('a key that is gone from the keychain is replaced, and the old one is listed as retired', async () => {
    const h = harness()
    const old = ready(await h.load())
    h.secrets.values.clear()
    const next = ready(await h.load())
    expect(next.fingerprint).not.toBe(old.fingerprint)
    expect(next.retired).toEqual([old.keyId])
    expect(h.cluster['hubIdentity']).toMatchObject({
      keyId: next.keyId,
      retired: [{ keyId: old.keyId, publicKeySpki: old.publicKeySpki, retiredAt: 1_000 }],
    })
    expect(h.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('new identity key'),
      expect.objectContaining({ meta: { keyId: next.keyId, previousKeyId: old.keyId } }),
    )
    expect(ready(await h.load()).retired).toEqual([old.keyId])
  })

  it('a stored public key that cannot be read is not taken for one that never was', async () => {
    const h = harness()
    h.cluster['hubIdentity'] = { keyId: 'damaged' }
    const next = ready(await h.load())
    expect(h.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('new identity key'),
      expect.objectContaining({ meta: { keyId: next.keyId, previousKeyId: 'unreadable' } }),
    )
    expect(h.cluster['hubIdentity']).toMatchObject({ keyId: next.keyId })
  })

  it('a first key is made without a warning', async () => {
    const h = harness()
    await h.load()
    expect(h.log.warn).not.toHaveBeenCalled()
  })

  it('a key that is there stays when the stored public key cannot be read, and the log says so', async () => {
    const h = harness()
    const first = ready(await h.load())
    h.cluster['hubIdentity'] = 'damaged'
    expect(ready(await h.load()).fingerprint).toBe(first.fingerprint)
    expect(h.log.warn).toHaveBeenCalledTimes(1)
    expect(h.log.warn).toHaveBeenCalledWith(expect.stringContaining('earlier keys are not known'))
    expect(h.cluster['hubIdentity']).toMatchObject({ keyId: first.keyId })
  })

  it('the key of the keychain wins over what the settings say', async () => {
    const h = harness()
    const old = ready(await h.load())
    const record = structuredClone(h.cluster['hubIdentity'])
    h.secrets.values.clear()
    const next = ready(await h.load())
    h.cluster['hubIdentity'] = record
    const again = ready(await h.load())
    expect(again.fingerprint).toBe(next.fingerprint)
    expect(again.retired).toEqual([old.keyId])
  })

  it('a creation that stopped between the two writes is completed with the same key', async () => {
    const h = harness()
    h.failing.write = true
    const first = ready(await h.load())
    expect(h.cluster).toEqual({})
    h.failing.write = false
    expect(ready(await h.load()).fingerprint).toBe(first.fingerprint)
    expect(h.cluster['hubIdentity']).toMatchObject({ keyId: first.keyId })
  })

  it('a stored key is used while the settings cannot be read, and they are not written', async () => {
    const h = harness()
    const first = ready(await h.load())
    const before = structuredClone(h.cluster)
    h.failing.read = true
    expect(ready(await h.load()).fingerprint).toBe(first.fingerprint)
    expect(h.cluster).toEqual(before)
  })

  it('a key that cannot be stored is not used', async () => {
    const h = harness()
    h.secrets.failNextPut()
    expect((await h.load()).state).toBe('unavailable')
    expect(h.cluster).toEqual({})
  })

  it('a stored value that is no P-256 private key is neither used nor replaced nor repeated', async () => {
    const other = generateKeyPairSync('ec', { namedCurve: 'P-384' })
    const values = [
      'not a key',
      other.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    ]
    for (const value of values) {
      const h = harness()
      h.secrets.values.set(HUB_IDENTITY_KEY_REF, value)
      const state = await h.load()
      expect(state).toEqual({ state: 'unavailable', reason: 'the stored value is not a P-256 key' })
      expect(h.secrets.values.get(HUB_IDENTITY_KEY_REF)).toBe(value)
    }
  })

  it('SECURITY: the private half is in the keychain and nowhere else', async () => {
    const h = harness()
    const state = await h.load()
    const pem = h.secrets.values.get(HUB_IDENTITY_KEY_REF) ?? ''
    const secret = pem.split('\n')[1] ?? ''
    expect(secret.length).toBeGreaterThan(40)
    const seen = [
      inspect(state, { depth: null, showHidden: true }),
      JSON.stringify(state),
      JSON.stringify(h.cluster),
      JSON.stringify([h.log.info.mock.calls, h.log.warn.mock.calls, h.log.error.mock.calls]),
    ].join('\n')
    expect(seen).not.toContain(secret)
    expect(seen).not.toContain('PRIVATE KEY')
  })
})
