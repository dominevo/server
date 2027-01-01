/** Which key a hub takes for an author: only one a signature proves, and a changed one only by a walk. */
import { describe, expect, it } from 'vitest'
import type { AppKeyHandover } from '../../capabilities/app-source.cap.js'
import { decideAppAuthorKey, walkAppKeyHandovers } from '../app-author-key.js'
import type { AppBuildSigningInput } from '../app-build-signing.js'
import { nodeAppBuildVerifier } from '../app-build-verifier-node.js'
import { APP_KEY_HANDOVERS_MAX } from '../app-key-handover.js'
import { authorSignature, handover, type RunKey, runKey } from './run-keys.js'

const PACKAGE = '@example/demo-apps'
const verifier = nodeAppBuildVerifier

const build: AppBuildSigningInput = {
  packageName: PACKAGE,
  addonId: 'demo-apps',
  appId: 'demo',
  version: '1.4.2+0a1b2c3d4e5f',
  hostApi: 35,
  nativeSha256: 'a'.repeat(64),
  webSha256: 'b'.repeat(64),
}

const known = ({ publicKey, fingerprint }: RunKey) => ({ publicKey, fingerprint })

/** `count` keys, each handing over to the next. */
function chain(count: number): { keys: RunKey[]; handovers: AppKeyHandover[] } {
  const keys = Array.from({ length: count }, () => runKey())
  const handovers = keys.slice(1).map((key, index) => {
    const before = keys[index]
    if (before === undefined) throw new Error('a chain has a key before each step')
    return handover(PACKAGE, before, key)
  })
  return { keys, handovers }
}

function keyAt(keys: readonly RunKey[], index: number): RunKey {
  const key = keys.at(index)
  if (key === undefined) throw new Error(`no key ${index}`)
  return key
}

describe('walkAppKeyHandovers', () => {
  it('reaches the next key in one step', () => {
    const { keys, handovers } = chain(2)
    const walk = walkAppKeyHandovers({
      packageName: PACKAGE,
      from: known(keyAt(keys, 0)),
      to: keyAt(keys, 1).fingerprint,
      handovers,
      verifier,
    })
    expect(walk).toEqual({ status: 'reached', steps: 1 })
  })

  it('a hub that skipped releases starts at the key it knows, in the middle of the list', () => {
    const { keys, handovers } = chain(5)
    const walk = walkAppKeyHandovers({
      packageName: PACKAGE,
      from: known(keyAt(keys, 1)),
      to: keyAt(keys, 4).fingerprint,
      handovers,
      verifier,
    })
    expect(walk).toEqual({ status: 'reached', steps: 3 })
  })

  it('stops at the wanted key and does not look at what follows it', () => {
    const { keys, handovers } = chain(3)
    const broken = [...handovers.slice(0, 1), { ...handovers[1], signature: 'AAAA' }]
    const walk = walkAppKeyHandovers({
      packageName: PACKAGE,
      from: known(keyAt(keys, 0)),
      to: keyAt(keys, 1).fingerprint,
      handovers: JSON.parse(JSON.stringify(broken)),
      verifier,
    })
    expect(walk).toEqual({ status: 'reached', steps: 1 })
  })

  it.each([
    ['none at all', (): AppKeyHandover[] => [], 'no-handovers'],
    [
      'a step signed by the new key itself',
      (keys: RunKey[]): AppKeyHandover[] => [
        { ...handover(PACKAGE, keyAt(keys, 1), keyAt(keys, 1)), from: keyAt(keys, 0).fingerprint },
      ],
      'step-does-not-verify',
    ],
    [
      'a step signed for another package',
      (keys: RunKey[]): AppKeyHandover[] => [
        handover('@example/other-apps', keyAt(keys, 0), keyAt(keys, 1)),
      ],
      'step-does-not-verify',
    ],
    [
      'a list that starts at a key the hub never knew',
      (keys: RunKey[]): AppKeyHandover[] => [handover(PACKAGE, runKey(), keyAt(keys, 1))],
      'no-step-from-the-known-key',
    ],
    [
      'a list that ends somewhere else',
      (keys: RunKey[]): AppKeyHandover[] => [handover(PACKAGE, keyAt(keys, 0), runKey())],
      'does-not-reach-the-key',
    ],
    [
      'a second step that does not start where the first ended',
      (keys: RunKey[]): AppKeyHandover[] => [
        handover(PACKAGE, keyAt(keys, 0), runKey()),
        handover(PACKAGE, runKey(), keyAt(keys, 1)),
      ],
      'step-out-of-order',
    ],
    [
      'a new key that is not 32 bytes',
      (keys: RunKey[]): AppKeyHandover[] => [
        { ...handover(PACKAGE, keyAt(keys, 0), keyAt(keys, 1)), publicKey: 'AAAA' },
      ],
      'malformed-step',
    ],
  ])('is broken by %s', (_what, make, reason) => {
    const keys = [runKey(), runKey()]
    const walk = walkAppKeyHandovers({
      packageName: PACKAGE,
      from: known(keyAt(keys, 0)),
      to: keyAt(keys, 1).fingerprint,
      handovers: make(keys),
      verifier,
    })
    expect(walk).toEqual({ status: 'broken', reason })
  })

  it(`walks ${APP_KEY_HANDOVERS_MAX} handovers and not one more`, () => {
    const { keys, handovers } = chain(APP_KEY_HANDOVERS_MAX + 2)
    const from = known(keyAt(keys, 0))
    const most = handovers.slice(0, APP_KEY_HANDOVERS_MAX)
    const to = keyAt(keys, APP_KEY_HANDOVERS_MAX).fingerprint
    expect(
      walkAppKeyHandovers({ packageName: PACKAGE, from, to, handovers: most, verifier }),
    ).toEqual({ status: 'reached', steps: APP_KEY_HANDOVERS_MAX })
    expect(walkAppKeyHandovers({ packageName: PACKAGE, from, to, handovers, verifier })).toEqual({
      status: 'broken',
      reason: 'too-many-handovers',
    })
  })
})

describe('decideAppAuthorKey', () => {
  const first = runKey()
  const second = runKey()
  const signedBy = (key: RunKey) => ({
    build,
    signature: authorSignature(key, build),
    publicKey: key.publicKey,
    handovers: undefined,
    verifier,
  })

  it('remembers the first key that proves itself with a signature', () => {
    expect(decideAppAuthorKey({ ...signedBy(first), known: null })).toEqual({
      kind: 'remember',
      how: 'first-install',
      key: known(first),
      steps: 0,
    })
  })

  it('never takes a key that signed nothing: the manifest names one key, another signed', () => {
    const question = { ...signedBy(first), publicKey: second.publicKey, known: null }
    expect(decideAppAuthorKey(question)).toEqual({
      kind: 'silent',
      reason: 'key-id-is-not-the-fingerprint',
    })
    const renamed = {
      ...question,
      signature: { keyId: second.fingerprint, value: question.signature.value },
    }
    expect(decideAppAuthorKey(renamed)).toEqual({ kind: 'silent', reason: 'does-not-verify' })
  })

  it('takes no key from a signature made for another package', () => {
    const elsewhere = { ...build, packageName: '@example/other-apps' }
    const question = { ...signedBy(first), build: elsewhere, known: null }
    expect(decideAppAuthorKey(question)).toEqual({ kind: 'silent', reason: 'does-not-verify' })
  })

  it.each([
    ['no signature', { signature: undefined }, 'no-signature'],
    [
      'no public key: a build signed with a key of this project',
      { publicKey: undefined },
      'no-public-key',
    ],
    ['a public key that is not 32 bytes', { publicKey: 'AAAA' }, 'malformed-public-key'],
    ['a missing digest', { build: { ...build, webSha256: undefined } }, 'digest-missing'],
    ['values no signature can speak for', { build: { ...build, appId: '' } }, 'values-refused'],
  ])('says nothing with %s', (_what, change, reason) => {
    expect(decideAppAuthorKey({ ...signedBy(first), ...change, known: null })).toEqual({
      kind: 'silent',
      reason,
    })
  })

  it('knows the accepted key again', () => {
    expect(decideAppAuthorKey({ ...signedBy(first), known: known(first) })).toEqual({
      kind: 'known',
    })
  })

  it('a changed key with an unbroken handover is remembered without a question', () => {
    const question = {
      ...signedBy(second),
      handovers: [handover(PACKAGE, first, second)],
      known: known(first),
    }
    expect(decideAppAuthorKey(question)).toEqual({
      kind: 'remember',
      how: 'handover',
      key: known(second),
      steps: 1,
    })
  })

  it('a changed key without a handover waits, and so does one whose handover is forged', () => {
    const bare = { ...signedBy(second), known: known(first) }
    expect(decideAppAuthorKey(bare)).toEqual({
      kind: 'pending',
      key: known(second),
      reason: 'no-handovers',
    })
    const forged = [{ ...handover(PACKAGE, second, second), from: first.fingerprint }]
    expect(decideAppAuthorKey({ ...bare, handovers: forged })).toEqual({
      kind: 'pending',
      key: known(second),
      reason: 'step-does-not-verify',
    })
  })

  it('a changed key that proves nothing changes nothing, whatever handover comes with it', () => {
    const question = {
      ...signedBy(second),
      signature: { keyId: second.fingerprint, value: first.sign('anything') },
      handovers: [handover(PACKAGE, first, second)],
      known: known(first),
    }
    expect(decideAppAuthorKey(question)).toEqual({ kind: 'silent', reason: 'does-not-verify' })
  })
})
