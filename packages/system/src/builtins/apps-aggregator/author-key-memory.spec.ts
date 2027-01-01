/** The hub's memory of an author's key: what gets in, what waits, and what a failed read must not do. */
import { generateKeyPairSync, sign } from 'node:crypto'
import {
  type AppBuildSignature,
  type AppBuildSigningInput,
  type AppBuildVerifier,
  type AppInfo,
  type AppKeyHandover,
  appBuildSigningText,
  appKeyHandoverText,
} from '@dominevo/types'
import { nodeAppBuildVerifier } from '@dominevo/types/node'
import { describe, expect, it, vi } from 'vitest'
import {
  AUTHOR_KEY_AUDIT_MAX_ROWS,
  AUTHOR_KEY_AUDIT_STORE_KEY,
  AUTHOR_KEYS_STORE_KEY,
  AuthorKeyMemory,
  type AuthorKeyStoreRead,
} from './author-key-memory.js'

const PACKAGE = '@example/demo-apps'
const NATIVE = 'dist/rn-app/index.native.js'
const WEB = 'dist/rn-app/index.web.js'
const DIGESTS = { native: 'a'.repeat(64), web: 'b'.repeat(64) }

/** A key of this run only: made here, never stored. */
interface RunKey {
  readonly publicKey: string
  readonly fingerprint: string
  readonly sign: (text: string) => string
}

function runKey(): RunKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const { x } = publicKey.export({ format: 'jwk' })
  if (typeof x !== 'string') throw new Error('a generated key has public bytes')
  const raw = Buffer.from(x, 'base64url').toString('base64')
  const fingerprint = nodeAppBuildVerifier.fingerprintOf(raw)
  if (fingerprint === null) throw new Error('a generated key has a fingerprint')
  return {
    publicKey: raw,
    fingerprint,
    sign: (text) => sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64'),
  }
}

function handover(from: RunKey, to: RunKey, packageName = PACKAGE): AppKeyHandover {
  const text = appKeyHandoverText({
    packageName,
    fromFingerprint: from.fingerprint,
    publicKey: to.publicKey,
  })
  if (text.status !== 'ok') throw new Error(text.status)
  return { from: from.fingerprint, publicKey: to.publicKey, signature: from.sign(text.text) }
}

interface AppOptions {
  readonly packageName?: string
  readonly version?: string
  readonly handovers?: readonly AppKeyHandover[]
  /** Replaces the signature the key would make; with no key, a signature that names no public key. */
  readonly signature?: AppBuildSignature
  /** A second build, signed by this key. */
  readonly beta?: RunKey
  readonly betaHandovers?: readonly AppKeyHandover[]
  readonly addonId?: string
}

function inputOf(
  packageName: string,
  version: string,
  addonId = 'demo-apps',
): AppBuildSigningInput {
  return {
    packageName,
    addonId,
    appId: 'demo',
    version,
    hostApi: 35,
    nativeSha256: DIGESTS.native,
    webSha256: DIGESTS.web,
  }
}

function signatureOf(key: RunKey, input: AppBuildSigningInput): AppBuildSignature {
  const text = appBuildSigningText(input)
  if (text.status !== 'ok') throw new Error(text.status)
  return { keyId: key.fingerprint, value: key.sign(text.text) }
}

/** The app as the list holds it before the memory: provider, package and digests stamped. */
function app(key: RunKey | null, options: AppOptions = {}): AppInfo {
  const packageName = options.packageName ?? PACKAGE
  const version = options.version ?? '1.0.0'
  const addonId = options.addonId ?? 'demo-apps'
  const signed =
    key === null
      ? options.signature === undefined
        ? {}
        : { signature: options.signature }
      : {
          signature: options.signature ?? signatureOf(key, inputOf(packageName, version, addonId)),
          publicKey: key.publicKey,
          ...(options.handovers === undefined ? {} : { handovers: [...options.handovers] }),
        }
  const beta =
    options.beta === undefined
      ? {}
      : {
          beta: {
            native: 'dist/rn-app/beta/index.native.js',
            web: 'dist/rn-app/beta/index.web.js',
            hostApi: 35,
            version: '2.0.0-beta',
            signature: signatureOf(options.beta, inputOf(packageName, '2.0.0-beta', addonId)),
            publicKey: options.beta.publicKey,
            ...(options.betaHandovers === undefined
              ? {}
              : { handovers: [...options.betaHandovers] }),
          },
        }
  return {
    addonId,
    addonVersion: '1.0.0',
    packageName,
    app: {
      id: 'demo',
      label: { key: 'apps.demo', fallback: 'Demo' },
      icon: { kind: 'glyph', name: 'box' },
      entry: {
        kind: 'rn-plugin',
        native: NATIVE,
        web: WEB,
        hostApi: 35,
        version,
        ...signed,
        ...beta,
      },
      reach: { kind: 'hub' },
      adminOnly: false,
      nav: [],
      takesSharedSearch: false,
      settings: null,
    },
    assets: {
      [NATIVE]: { sha256: DIGESTS.native, bytes: 10 },
      [WEB]: { sha256: DIGESTS.web, bytes: 10 },
      'dist/rn-app/beta/index.native.js': { sha256: DIGESTS.native, bytes: 10 },
      'dist/rn-app/beta/index.web.js': { sha256: DIGESTS.web, bytes: 10 },
    },
  }
}

function world(initial: Record<string, unknown> = {}) {
  const store: Record<string, unknown> = { ...initial }
  const faults = { read: false, write: false, readKey: '' }
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const write = vi.fn(async (patch: Readonly<Record<string, unknown>>) => {
    // A write takes a turn of the loop, as a store does: a second change can start meanwhile.
    await new Promise((resolve) => setImmediate(resolve))
    if (faults.write) throw new Error('disk full')
    Object.assign(store, JSON.parse(JSON.stringify(patch)))
  })
  const verify = vi.fn(nodeAppBuildVerifier.verify)
  const verifier: AppBuildVerifier = { fingerprintOf: nodeAppBuildVerifier.fingerprintOf, verify }
  let now = 1_000
  const memory = (): AuthorKeyMemory =>
    new AuthorKeyMemory({
      logger,
      verifier,
      write,
      now: () => (now += 1),
      read: async (key): Promise<AuthorKeyStoreRead> => {
        if (faults.read || faults.readKey === key)
          return { kind: 'unreadable', reason: 'database is locked' }
        return key in store ? { kind: 'present', value: store[key] } : { kind: 'absent' }
      },
    })
  return { store, faults, logger, write, verify, memory }
}

const authorOf = async (memory: AuthorKeyMemory, info: AppInfo) =>
  (await memory.stamp([info]))[0]?.author

const everything = { limit: 100 }

describe('the first key', () => {
  it('is remembered from the first build whose signature it proves, and stamped on the app', async () => {
    const key = runKey()
    const w = world()
    const memory = w.memory()
    expect(await authorOf(memory, app(key))).toEqual({
      acceptedKey: key.publicKey,
      fingerprint: key.fingerprint,
    })
    expect(await memory.list()).toEqual([
      {
        packageName: PACKAGE,
        publicKey: key.publicKey,
        fingerprint: key.fingerprint,
        since: expect.any(Number),
        how: 'first-install',
      },
    ])
    expect(w.store[AUTHOR_KEYS_STORE_KEY]).toHaveProperty([PACKAGE, 'fingerprint'], key.fingerprint)
    const { rows } = await memory.listAudit(everything)
    expect(rows).toMatchObject([
      {
        action: 'author-key-remembered',
        actorUserId: 'system',
        subject: { kind: 'package', id: PACKAGE },
        detail: { how: 'first-install', fingerprint: key.fingerprint },
      },
    ])
  })

  it('is not taken from a build without a signature, or signed with a key of this project', async () => {
    const w = world()
    const memory = w.memory()
    expect(await authorOf(memory, app(null))).toBeUndefined()
    const withProjectSignature = app(null, { signature: { keyId: 'apps-1', value: 'AAAA' } })
    expect(await authorOf(memory, withProjectSignature)).toBeUndefined()
    expect(w.write).not.toHaveBeenCalled()
    expect(w.logger.warn).not.toHaveBeenCalled()
  })

  it('is never a key that signed nothing: a manifest that only names a key proves none', async () => {
    const [signer, named] = [runKey(), runKey()]
    const w = world()
    const memory = w.memory()
    const forged = app(named, {
      signature: { keyId: named.fingerprint, value: signer.sign('anything at all') },
    })
    expect(await authorOf(memory, forged)).toBeUndefined()
    await memory.stamp([forged])
    expect(w.write).not.toHaveBeenCalled()
    expect(w.logger.warn).toHaveBeenCalledTimes(1)
    expect(w.logger.warn).toHaveBeenCalledWith(
      'app build says nothing about its author key: its signature proves none',
      {
        meta: { packageName: PACKAGE, appId: 'demo', version: '1.0.0', reason: 'does-not-verify' },
      },
    )
  })

  it('is not taken from a signature made for another package', async () => {
    const key = runKey()
    const w = world()
    const elsewhere = signatureOf(key, inputOf('@example/other-apps', '1.0.0'))
    expect(await authorOf(w.memory(), app(key, { signature: elsewhere }))).toBeUndefined()
    expect(w.write).not.toHaveBeenCalled()
  })

  it('an author a declaration wrote itself is dropped', async () => {
    const claimed = { acceptedKey: runKey().publicKey, fingerprint: 'c'.repeat(64) }
    const w = world()
    expect(await authorOf(w.memory(), { ...app(null), author: claimed })).toBeUndefined()
  })

  it('costs one signature check, not one per list', async () => {
    const key = runKey()
    const w = world()
    const memory = w.memory()
    await memory.stamp([app(key)])
    await memory.stamp([app(key)])
    const settled = w.verify.mock.calls.length
    await memory.stamp([app(key)])
    await memory.stamp([app(key)])
    expect(settled).toBeGreaterThan(0)
    expect(w.verify.mock.calls.length).toBe(settled)
    expect(w.write).toHaveBeenCalledTimes(1)
  })
})

describe('a changed key', () => {
  it('with an unbroken handover becomes the accepted key without a question', async () => {
    const [first, second] = [runKey(), runKey()]
    const w = world()
    const memory = w.memory()
    await memory.stamp([app(first)])
    const next = app(second, { version: '1.1.0', handovers: [handover(first, second)] })
    expect(await authorOf(memory, next)).toEqual({
      acceptedKey: second.publicKey,
      fingerprint: second.fingerprint,
    })
    expect(await memory.list()).toMatchObject([
      { fingerprint: second.fingerprint, how: 'handover' },
    ])
    const { rows } = await memory.listAudit(everything)
    expect(rows[0]).toMatchObject({
      action: 'author-key-remembered',
      detail: {
        how: 'handover',
        before: first.fingerprint,
        fingerprint: second.fingerprint,
        steps: 1,
      },
    })
  })

  it('without a handover waits: the old key stays accepted and the new one is named as waiting', async () => {
    const [first, second] = [runKey(), runKey()]
    const w = world()
    const memory = w.memory()
    await memory.stamp([app(first)])
    const next = app(second, { version: '1.1.0' })
    const expected = {
      acceptedKey: first.publicKey,
      fingerprint: first.fingerprint,
      pendingFingerprint: second.fingerprint,
    }
    expect(await authorOf(memory, next)).toEqual(expected)
    expect(await authorOf(memory, next)).toEqual(expected)
    expect(await memory.list()).toMatchObject([
      {
        fingerprint: first.fingerprint,
        how: 'first-install',
        pending: {
          fingerprint: second.fingerprint,
          publicKey: second.publicKey,
          reason: 'no-handovers',
        },
      },
    ])
    const { rows } = await memory.listAudit(everything)
    expect(rows.map((row) => row.action)).toEqual(['author-key-waiting', 'author-key-remembered'])
    expect(rows[0]).toMatchObject({ outcome: 'skipped', reason: 'no-handovers' })
    expect(w.logger.warn).toHaveBeenCalledTimes(1)
  })

  it('with a handover signed for another package waits too', async () => {
    const [first, second] = [runKey(), runKey()]
    const w = world()
    const memory = w.memory()
    await memory.stamp([app(first)])
    const handovers = [handover(first, second, '@example/other-apps')]
    const author = await authorOf(memory, app(second, { version: '1.1.0', handovers }))
    expect(author).toMatchObject({
      fingerprint: first.fingerprint,
      pendingFingerprint: second.fingerprint,
    })
  })

  it('on the beta build only is named as waiting while the stable build keeps its key', async () => {
    const [first, second] = [runKey(), runKey()]
    const w = world()
    const author = await authorOf(w.memory(), app(first, { beta: second }))
    expect(author).toEqual({
      acceptedKey: first.publicKey,
      fingerprint: first.fingerprint,
      pendingFingerprint: second.fingerprint,
    })
  })

  it('is no longer named as waiting once the installed version is signed with the old key again', async () => {
    const [first, second] = [runKey(), runKey()]
    const w = world()
    const memory = w.memory()
    await memory.stamp([app(first)])
    await memory.stamp([app(second, { version: '1.1.0' })])
    expect(await authorOf(memory, app(first))).toEqual({
      acceptedKey: first.publicKey,
      fingerprint: first.fingerprint,
    })
  })
})

describe('an administrator', () => {
  async function waiting() {
    const [first, second] = [runKey(), runKey()]
    const w = world()
    const memory = w.memory()
    await memory.stamp([app(first)])
    const next = app(second, { version: '1.1.0' })
    await memory.stamp([next])
    return { first, second, w, memory, next }
  }

  it('accepts the waiting key, and the app then carries it', async () => {
    const { first, second, memory, next } = await waiting()
    const answer = await memory.accept({
      packageName: PACKAGE,
      fingerprint: second.fingerprint,
      userId: 'admin-1',
    })
    expect(answer).toEqual({ ok: true })
    expect(await authorOf(memory, next)).toEqual({
      acceptedKey: second.publicKey,
      fingerprint: second.fingerprint,
    })
    expect(await memory.list()).toMatchObject([
      { fingerprint: second.fingerprint, how: 'administrator' },
    ])
    expect((await memory.list())[0]).not.toHaveProperty('pending')
    const { rows } = await memory.listAudit(everything)
    expect(rows[0]).toMatchObject({
      action: 'author-key-accepted',
      actorUserId: 'admin-1',
      detail: { before: first.fingerprint, fingerprint: second.fingerprint },
    })
  })

  it('accepts only the key that was named: another fingerprint changes nothing', async () => {
    const { first, memory, w } = await waiting()
    const writes = w.write.mock.calls.length
    const other = runKey().fingerprint
    expect(
      await memory.accept({ packageName: PACKAGE, fingerprint: other, userId: 'admin-1' }),
    ).toEqual({
      ok: false,
      reason: 'another-key-pending',
    })
    expect(w.write.mock.calls.length).toBe(writes)
    expect(await memory.list()).toMatchObject([{ fingerprint: first.fingerprint }])
  })

  it('has nothing to accept where no key waits, or none is remembered', async () => {
    const key = runKey()
    const w = world()
    const memory = w.memory()
    const ask = { packageName: PACKAGE, fingerprint: key.fingerprint, userId: 'admin-1' }
    expect(await memory.accept(ask)).toEqual({ ok: false, reason: 'no-key-remembered' })
    await memory.stamp([app(key)])
    expect(await memory.accept(ask)).toEqual({ ok: false, reason: 'nothing-pending' })
  })

  it('forgets a key, and the next signed build is a first install again', async () => {
    const [first, second] = [runKey(), runKey()]
    const w = world()
    const memory = w.memory()
    await memory.stamp([app(first)])
    expect(await memory.forget({ packageName: PACKAGE, userId: 'admin-1' })).toEqual({ ok: true })
    expect(await memory.list()).toEqual([])
    const author = await authorOf(memory, app(second, { version: '1.1.0' }))
    expect(author).toEqual({ acceptedKey: second.publicKey, fingerprint: second.fingerprint })
    const { rows } = await memory.listAudit(everything)
    expect(rows.map((row) => [row.action, row.actorUserId])).toEqual([
      ['author-key-remembered', 'system'],
      ['author-key-forgotten', 'admin-1'],
      ['author-key-remembered', 'system'],
    ])
  })
})

describe('what the memory outlives', () => {
  it('the package: a list without it forgets nothing, and so does a restart', async () => {
    const [first, second] = [runKey(), runKey()]
    const w = world()
    await w.memory().stamp([app(first)])
    const restarted = w.memory()
    await restarted.stamp([])
    expect(await restarted.list()).toMatchObject([{ fingerprint: first.fingerprint }])
    const author = await authorOf(restarted, app(second, { version: '2.0.0' }))
    expect(author).toMatchObject({
      fingerprint: first.fingerprint,
      pendingFingerprint: second.fingerprint,
    })
  })

  it('a read that fails: no app carries an author, nothing is written, and no key is a first install', async () => {
    const [first, second] = [runKey(), runKey()]
    const w = world()
    await w.memory().stamp([app(first)])
    const writes = w.write.mock.calls.length
    const restarted = w.memory()
    w.faults.read = true
    const changed = app(second, { version: '2.0.0' })
    expect(await authorOf(restarted, changed)).toBeUndefined()
    expect(w.write.mock.calls.length).toBe(writes)
    await expect(restarted.list()).rejects.toThrow('could not be read')
    await expect(restarted.listAudit(everything)).rejects.toThrow('could not be read')
    expect(
      await restarted.accept({
        packageName: PACKAGE,
        fingerprint: second.fingerprint,
        userId: 'a',
      }),
    ).toEqual({ ok: false, reason: 'not-stored' })
    w.faults.read = false
    expect(await authorOf(restarted, changed)).toMatchObject({
      fingerprint: first.fingerprint,
      pendingFingerprint: second.fingerprint,
    })
  })

  it('a store that holds something else: it is left untouched and nothing is remembered over it', async () => {
    const w = world({ [AUTHOR_KEYS_STORE_KEY]: { [PACKAGE]: { fingerprint: 'not one' } } })
    const before = JSON.stringify(w.store)
    expect(await authorOf(w.memory(), app(runKey()))).toBeUndefined()
    expect(w.write).not.toHaveBeenCalled()
    expect(JSON.stringify(w.store)).toBe(before)
  })

  it('a write that fails: the key is not stamped until it is stored, and the next list stores it', async () => {
    const key = runKey()
    const w = world()
    const memory = w.memory()
    w.faults.write = true
    expect(await authorOf(memory, app(key))).toBeUndefined()
    expect(w.logger.error).toHaveBeenCalledTimes(1)
    w.faults.write = false
    expect(await authorOf(memory, app(key))).toMatchObject({ fingerprint: key.fingerprint })
    expect(w.store[AUTHOR_KEYS_STORE_KEY]).toHaveProperty([PACKAGE, 'how'], 'first-install')
  })

  it(`keeps at most ${AUTHOR_KEY_AUDIT_MAX_ROWS} audit rows, the newest`, async () => {
    const row = (id: number) => ({
      id: `old-${id}`,
      at: id,
      source: 'apps-aggregator',
      action: 'author-key-remembered',
      actorUserId: 'system',
      outcome: 'ok',
    })
    const full = Array.from({ length: AUTHOR_KEY_AUDIT_MAX_ROWS }, (_, id) => row(500 - id))
    const w = world({ [AUTHOR_KEY_AUDIT_STORE_KEY]: full })
    await w.memory().stamp([app(runKey())])
    const stored = w.store[AUTHOR_KEY_AUDIT_STORE_KEY]
    if (!Array.isArray(stored)) throw new Error('no audit rows stored')
    expect(stored).toHaveLength(AUTHOR_KEY_AUDIT_MAX_ROWS)
    expect(stored[0]).toMatchObject({ action: 'author-key-remembered', subject: { id: PACKAGE } })
    expect(stored.at(-1)).toMatchObject({ id: 'old-2' })
  })
})

describe('a handover carried by a beta build', () => {
  function keys() {
    const [first, second] = [runKey(), runKey()]
    const w = world()
    const beta = { beta: second, betaHandovers: [handover(first, second)] }
    return { first, second, w, memory: w.memory(), both: app(first, beta) }
  }

  it('waits while the stable build is signed with the accepted key, list after list', async () => {
    const { first, second, w, memory, both } = keys()
    await memory.stamp([app(first)])
    const expected = {
      acceptedKey: first.publicKey,
      fingerprint: first.fingerprint,
      pendingFingerprint: second.fingerprint,
    }
    expect(await authorOf(memory, both)).toEqual(expected)
    const writes = w.write.mock.calls.length
    expect(await authorOf(memory, both)).toEqual(expected)
    expect(await authorOf(memory, both)).toEqual(expected)
    expect(w.write.mock.calls.length).toBe(writes)
    const { rows } = await memory.listAudit(everything)
    expect(rows.map((row) => row.action)).toEqual(['author-key-waiting', 'author-key-remembered'])
    expect(rows[0]).toMatchObject({ reason: 'accepted-key-still-in-use' })
  })

  it('does not undo an administrator who accepted the key of the stable build', async () => {
    const { first, second, memory, both } = keys()
    await memory.stamp([app(first)])
    // The stable build itself moves with the handover, and then goes back.
    await memory.stamp([app(second, { version: '1.1.0', handovers: [handover(first, second)] })])
    await memory.stamp([both])
    expect(
      await memory.accept({
        packageName: PACKAGE,
        fingerprint: first.fingerprint,
        userId: 'admin-1',
      }),
    ).toEqual({ ok: true })
    await memory.stamp([both])
    const settled = (await memory.listAudit(everything)).rows.length
    await memory.stamp([both])
    await memory.stamp([both])
    expect(await memory.list()).toMatchObject([
      { fingerprint: first.fingerprint, how: 'administrator' },
    ])
    expect((await memory.listAudit(everything)).rows).toHaveLength(settled)
  })

  it('is followed once the stable build carries it', async () => {
    const { first, second, memory, both } = keys()
    await memory.stamp([app(first)])
    await memory.stamp([both])
    const moved = app(second, { version: '2.0.0', handovers: [handover(first, second)] })
    expect(await authorOf(memory, moved)).toEqual({
      acceptedKey: second.publicKey,
      fingerprint: second.fingerprint,
    })
  })
})

describe('the key that waits', () => {
  async function threeKeys() {
    const [accepted, stableKey, betaKey] = [runKey(), runKey(), runKey()]
    const w = world()
    const memory = w.memory()
    await memory.stamp([app(accepted)])
    // First by addon id, and a beta: the stable build of the other addon still comes before it.
    const one = app(accepted, { addonId: 'a-apps', beta: betaKey })
    const two = app(stableKey, { addonId: 'b-apps' })
    return { stableKey, betaKey, w, memory, one, two }
  }

  it('is one and the same whatever the order of the list and whoever asks: stable first', async () => {
    const { stableKey, w, memory, one, two } = await threeKeys()
    await memory.stamp([one, two])
    const writes = w.write.mock.calls.length
    const rows = (await memory.listAudit(everything)).rows.length
    await memory.stamp([two, one])
    const [narrow] = await memory.stamp([one], [one, two])
    expect(narrow?.author?.pendingFingerprint).toBe(stableKey.fingerprint)
    expect(w.write.mock.calls.length).toBe(writes)
    expect((await memory.listAudit(everything)).rows).toHaveLength(rows)
    expect(
      await memory.accept({
        packageName: PACKAGE,
        fingerprint: stableKey.fingerprint,
        userId: 'admin-1',
      }),
    ).toEqual({ ok: true })
  })

  it('has one audit row per pair, and the one shown is the one accept takes', async () => {
    const { stableKey, betaKey, memory, one, two } = await threeKeys()
    await memory.stamp([one, two])
    await memory.stamp([one])
    const author = await authorOf(memory, two)
    await memory.stamp([one])
    await memory.stamp([one, two])
    const { rows } = await memory.listAudit(everything)
    const waiting = rows.filter((row) => row.action === 'author-key-waiting')
    expect(waiting.map((row) => row.detail?.['waiting'])).toEqual([
      betaKey.fingerprint,
      stableKey.fingerprint,
    ])
    expect(author?.pendingFingerprint).toBe(stableKey.fingerprint)
  })
})

describe('a stored audit that is not an audit', () => {
  it.each([
    'nonsense',
    [{ id: 1 }],
  ])('is left untouched, and nothing is written: %j', async (bad) => {
    const w = world({ [AUTHOR_KEY_AUDIT_STORE_KEY]: bad })
    const memory = w.memory()
    expect(await authorOf(memory, app(runKey()))).toBeUndefined()
    expect(w.write).not.toHaveBeenCalled()
    expect(w.store[AUTHOR_KEY_AUDIT_STORE_KEY]).toEqual(bad)
    await expect(memory.listAudit(everything)).rejects.toThrow('could not be read')
  })

  it('that cannot be read is not an empty one either', async () => {
    const w = world()
    w.faults.readKey = AUTHOR_KEY_AUDIT_STORE_KEY
    expect(await authorOf(w.memory(), app(runKey()))).toBeUndefined()
    expect(w.write).not.toHaveBeenCalled()
  })
})

describe('the marker for a memory that cannot be read', () => {
  it('is on every app then, and on none otherwise', async () => {
    const w = world()
    w.faults.read = true
    const memory = w.memory()
    expect((await memory.stamp([app(runKey())]))[0]).toMatchObject({ authorUnavailable: true })
    w.faults.read = false
    const claimed = { ...app(null), authorUnavailable: true }
    expect((await memory.stamp([claimed]))[0]).not.toHaveProperty('authorUnavailable')
  })
})

describe('a package named like a property of every object', () => {
  const named = { packageName: 'constructor' }

  it('has no key until a build proves one, and then has that one', async () => {
    const key = runKey()
    const w = world()
    const memory = w.memory()
    expect(await authorOf(memory, app(null, named))).toBeUndefined()
    const ask = { packageName: 'constructor', userId: 'admin-1' }
    expect(await memory.accept({ ...ask, fingerprint: key.fingerprint })).toEqual({
      ok: false,
      reason: 'no-key-remembered',
    })
    expect(await memory.forget(ask)).toEqual({ ok: false, reason: 'no-key-remembered' })
    expect(await authorOf(memory, app(key, named))).toEqual({
      acceptedKey: key.publicKey,
      fingerprint: key.fingerprint,
    })
  })
})

describe('two changes at once', () => {
  async function waiting() {
    const [first, second] = [runKey(), runKey()]
    const w = world()
    const memory = w.memory()
    await memory.stamp([app(first)])
    await memory.stamp([app(second, { version: '1.1.0' })])
    const other = app(runKey(), { packageName: '@example/other-apps' })
    return { second, w, memory, other }
  }

  it('a list that remembers a key does not undo an accept', async () => {
    const { second, w, memory, other } = await waiting()
    await Promise.all([
      memory.accept({ packageName: PACKAGE, fingerprint: second.fingerprint, userId: 'admin-1' }),
      memory.stamp([other]),
    ])
    expect(w.store[AUTHOR_KEYS_STORE_KEY]).toHaveProperty([PACKAGE, 'how'], 'administrator')
    expect(w.store[AUTHOR_KEYS_STORE_KEY]).toHaveProperty(['@example/other-apps'])
  })

  it('a forget does not undo the key a list is remembering', async () => {
    const { w, memory, other } = await waiting()
    await Promise.all([
      memory.stamp([other]),
      memory.forget({ packageName: PACKAGE, userId: 'admin-1' }),
    ])
    expect(w.store[AUTHOR_KEYS_STORE_KEY]).not.toHaveProperty([PACKAGE])
    expect(w.store[AUTHOR_KEYS_STORE_KEY]).toHaveProperty(['@example/other-apps'])
  })
})
