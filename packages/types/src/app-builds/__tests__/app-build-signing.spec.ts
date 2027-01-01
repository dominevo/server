/** The vectors are the contract: whoever signs and whoever verifies an app build runs the same file. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import * as client from '../../client.js'
import * as root from '../../index.js'
import {
  APP_BUILD_SIGNATURE_STATES,
  type AppBuildVerifier,
  appBuildSignatureState,
} from '../app-build-signature-state.js'
import { type AppBuildSigningInput, appBuildSigningText } from '../app-build-signing.js'
import { nodeAppBuildVerifier } from '../app-build-verifier-node.js'
import { AppBuildManifestSchema } from '../app-builds.js'
import { appKeyHandoverText, isAppPublicKey, shownKeyFingerprint } from '../app-key-handover.js'
import { runKey } from './run-keys.js'

const InputSchema = z.strictObject({
  packageName: z.string(),
  addonId: z.string(),
  appId: z.string(),
  version: z.string(),
  hostApi: z.number(),
  nativeSha256: z.string().nullish(),
  webSha256: z.string().nullish(),
})

const TextSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('ok'), text: z.string(), utf8Hex: z.string() }),
  z.strictObject({ status: z.literal('unknown'), missing: z.array(z.string()) }),
  z.strictObject({ status: z.literal('refused'), field: z.string(), reason: z.string() }),
])

const AuthorSchema = z.strictObject({
  acceptedKey: z.string(),
  fingerprint: z.string(),
  pendingFingerprint: z.string().optional(),
})

/** Strict all the way down: a key, or any other field, does not get into this file unseen. */
const VectorsSchema = z.strictObject({
  about: z.string(),
  format: z.literal(2),
  texts: z.array(z.strictObject({ name: z.string(), input: InputSchema, expected: TextSchema })),
  handoverTexts: z.array(
    z.strictObject({
      name: z.string(),
      input: z.strictObject({
        packageName: z.string(),
        fromFingerprint: z.string(),
        publicKey: z.string(),
      }),
      expected: TextSchema,
    }),
  ),
  fingerprints: z.array(
    z.strictObject({
      name: z.string(),
      publicKey: z.string(),
      fingerprint: z.string(),
      shown: z.string(),
    }),
  ),
  notPublicKeys: z.array(z.strictObject({ name: z.string(), publicKey: z.string() })),
  states: z.array(
    z.strictObject({
      name: z.string(),
      build: InputSchema,
      /** Left as it is written: a state case may hold a signature no schema would let through. */
      signature: z.unknown().optional(),
      trust: z.discriminatedUnion('kind', [
        z.strictObject({
          kind: z.literal('ours'),
          keys: z.record(z.string(), z.string()),
          devKeys: z.record(z.string(), z.string()).optional(),
        }),
        z.strictObject({ kind: z.literal('author'), author: AuthorSchema.nullish() }),
      ]),
      verifies: z.array(z.string()),
      expected: z.strictObject({ state: z.enum(APP_BUILD_SIGNATURE_STATES), reason: z.string() }),
    }),
  ),
})

const vectors = VectorsSchema.parse(
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL('../app-build-signing-vectors.json', import.meta.url)),
      'utf8',
    ),
  ),
)
const { texts, handoverTexts, fingerprints, notPublicKeys, states } = vectors

const withoutHex = (expected: z.infer<typeof TextSchema>): unknown => {
  if (expected.status !== 'ok') return expected
  return { status: 'ok', text: expected.text }
}

function firstInput(): AppBuildSigningInput {
  const [first] = texts
  if (first === undefined) throw new Error('no vectors')
  return first.input
}

/** As JSON gave it: the malformed signatures are the point of their cases. */
const signatureOf = (raw: unknown) =>
  raw === undefined ? undefined : JSON.parse(JSON.stringify(raw))

describe('appBuildSigningText', () => {
  it.each(texts)('$name', ({ input, expected }) => {
    expect(appBuildSigningText(input)).toEqual(withoutHex(expected))
    if (expected.status === 'ok') {
      expect(Buffer.from(expected.text, 'utf8').toString('hex')).toBe(expected.utf8Hex)
    }
  })

  it('is eight lines with nothing after the last, the package name right under the header', () => {
    const input = firstInput()
    const result = appBuildSigningText(input)
    if (result.status !== 'ok') throw new Error(result.status)
    expect(result.text.split('\n')).toEqual([
      'dominevo-app-build/2',
      input.packageName,
      input.addonId,
      input.appId,
      input.version,
      String(input.hostApi),
      input.nativeSha256,
      input.webSha256,
    ])
  })

  it.each([
    ['packageName', '42'],
    ['addonId', 'null'],
    ['appId', '7'],
    ['version', '["1.0.0"]'],
    ['nativeSha256', `["${'a'.repeat(64)}"]`],
    ['webSha256', '0'],
  ])('refuses %s when the JSON holds %s', (field, json) => {
    const input = { ...firstInput(), [field]: JSON.parse(json) }
    expect(appBuildSigningText(input)).toEqual({ status: 'refused', field, reason: 'not-a-string' })
  })

  it('refuses a package name that is not there', () => {
    const input = { ...firstInput(), packageName: JSON.parse('{}').packageName }
    const expected = { status: 'refused', field: 'packageName', reason: 'not-a-string' }
    expect(appBuildSigningText(input)).toEqual(expected)
  })

  it('is the same function for a client bundle and for the hub', () => {
    expect(client.appBuildSigningText).toBe(appBuildSigningText)
    expect(root.appBuildSigningText).toBe(appBuildSigningText)
    expect(client.appBuildSignatureState).toBe(appBuildSignatureState)
    expect(root.appBuildSignatureState).toBe(appBuildSignatureState)
    expect(client.appKeyHandoverText).toBe(appKeyHandoverText)
    expect(root.appKeyHandoverText).toBe(appKeyHandoverText)
  })
})

describe('appKeyHandoverText', () => {
  it.each(handoverTexts)('$name', ({ input, expected }) => {
    expect(appKeyHandoverText(input)).toEqual(withoutHex(expected))
    if (expected.status === 'ok') {
      expect(Buffer.from(expected.text, 'utf8').toString('hex')).toBe(expected.utf8Hex)
    }
  })
})

describe('a key fingerprint', () => {
  it.each(fingerprints)('$name', ({ publicKey, fingerprint, shown }) => {
    expect(isAppPublicKey(publicKey)).toBe(true)
    expect(nodeAppBuildVerifier.fingerprintOf(publicKey)).toBe(fingerprint)
    expect(shownKeyFingerprint(fingerprint)).toBe(shown)
  })

  it.each(notPublicKeys)('has none for $name', ({ publicKey }) => {
    expect(isAppPublicKey(publicKey)).toBe(false)
    expect(nodeAppBuildVerifier.fingerprintOf(publicKey)).toBeNull()
  })
})

describe('appBuildSignatureState, on the shared cases', () => {
  it.each(states)('$name', ({ build, signature, trust, verifies, expected }) => {
    const verifier: AppBuildVerifier = {
      fingerprintOf: (publicKey) => nodeAppBuildVerifier.fingerprintOf(publicKey),
      verify: (publicKey) => verifies.includes(publicKey),
    }
    const verdict = appBuildSignatureState({
      build,
      signature: signatureOf(signature),
      trust,
      verifier,
    })
    expect(verdict).toEqual(expected)
  })

  it('names every state at least once', () => {
    const named = new Set(states.map(({ expected }) => expected.state))
    expect([...named].sort()).toEqual([...APP_BUILD_SIGNATURE_STATES].sort())
  })
})

function textOf(input: AppBuildSigningInput): string {
  const result = appBuildSigningText(input)
  if (result.status !== 'ok') throw new Error(result.status)
  return result.text
}

describe('a real signature, with keys made in this run', () => {
  const ours = runKey()
  const dev = runKey()
  const author = runKey()
  const next = runKey()
  const build = firstInput()
  const verifier = nodeAppBuildVerifier

  const oursTrust = { kind: 'ours', keys: { 'run-1': ours.publicKey } } as const
  const authorTrust = {
    kind: 'author',
    author: { acceptedKey: author.publicKey, fingerprint: author.fingerprint },
  } as const

  it('of this project is signed-ours', () => {
    const signature = { keyId: 'run-1', value: ours.sign(textOf(build)) }
    expect(appBuildSignatureState({ build, signature, trust: oursTrust, verifier }).state).toBe(
      'signed-ours',
    )
  })

  it('of the development key is signed-dev only where that key was handed in', () => {
    const signature = { keyId: 'run-dev', value: dev.sign(textOf(build)) }
    const beta = { ...oursTrust, devKeys: { 'run-dev': dev.publicKey } }
    expect(appBuildSignatureState({ build, signature, trust: beta, verifier }).state).toBe(
      'signed-dev',
    )
    expect(appBuildSignatureState({ build, signature, trust: oursTrust, verifier })).toEqual({
      state: 'bad-signature',
      reason: 'key-not-known',
    })
  })

  it('of an author is signed-author under the accepted key', () => {
    const signature = { keyId: author.fingerprint, value: author.sign(textOf(build)) }
    expect(appBuildSignatureState({ build, signature, trust: authorTrust, verifier }).state).toBe(
      'signed-author',
    )
  })

  it.each([
    ['packageName', { packageName: '@example/other-apps' }],
    ['addonId', { addonId: 'other-apps' }],
    ['appId', { appId: 'Demo' }],
    ['appId written with a separate accent', { appId: 'cafe\u0301' }],
    ['version', { version: '1.4.3+0a1b2c3d4e5f' }],
    ['hostApi', { hostApi: 36 }],
    ['native bundle', { nativeSha256: 'a'.repeat(64) }],
    ['web bundle', { webSha256: 'a'.repeat(64) }],
    ['two bundles, swapped', { nativeSha256: build.webSha256, webSha256: build.nativeSha256 }],
  ])('is good for nothing under another %s', (_what, change) => {
    const signature = { keyId: author.fingerprint, value: author.sign(textOf(build)) }
    const other = { ...build, ...change }
    expect(
      appBuildSignatureState({ build: other, signature, trust: authorTrust, verifier }),
    ).toEqual({ state: 'bad-signature', reason: 'does-not-verify' })
  })

  it('over a text with another header is good for nothing', () => {
    const { packageName: _dropped, ...rest } = build
    const old = ['dominevo-app-build/1', ...Object.values(rest).map(String)].join('\n')
    const signature = { keyId: author.fingerprint, value: author.sign(old) }
    expect(appBuildSignatureState({ build, signature, trust: authorTrust, verifier }).state).toBe(
      'bad-signature',
    )
  })

  it.each([
    ['one bit changed', (value: Buffer) => Buffer.from(value.map((b, i) => (i === 3 ? b ^ 1 : b)))],
    ['cut to 63 bytes', (value: Buffer) => value.subarray(0, 63)],
    ['one byte too long', (value: Buffer) => Buffer.concat([value, Buffer.from([0])])],
  ])('with %s does not verify', (_what, change) => {
    const good = Buffer.from(author.sign(textOf(build)), 'base64')
    const signature = { keyId: author.fingerprint, value: change(good).toString('base64') }
    expect(appBuildSignatureState({ build, signature, trust: authorTrust, verifier })).toEqual({
      state: 'bad-signature',
      reason: 'does-not-verify',
    })
  })

  it('spelled in the URL alphabet or without its padding does not verify', () => {
    const text = textOf(build)
    const value = author.sign(text)
    expect(verifier.verify(author.publicKey, text, value)).toBe(true)
    expect(verifier.verify(author.publicKey, text, value.replace(/=+$/, ''))).toBe(false)
    const url = Buffer.from(value, 'base64').toString('base64url')
    expect(verifier.verify(author.publicKey, text, url)).toBe(false)
  })

  it('signed by a key the hub saw and nobody accepted is key-changed', () => {
    const signature = { keyId: next.fingerprint, value: next.sign(textOf(build)) }
    const trust = {
      kind: 'author',
      author: { ...authorTrust.author, pendingFingerprint: next.fingerprint },
    } as const
    expect(appBuildSignatureState({ build, signature, trust, verifier })).toEqual({
      state: 'key-changed',
      reason: 'key-not-accepted',
    })
  })

  it('never throws on 32 bytes that are no key', () => {
    const noKey = Buffer.alloc(32, 0xff).toString('base64')
    expect(verifier.verify(noKey, textOf(build), author.sign(textOf(build)))).toBe(false)
  })

  it('a handover is signed by the key that leaves, over its own text', () => {
    const handover = appKeyHandoverText({
      packageName: build.packageName,
      fromFingerprint: author.fingerprint,
      publicKey: next.publicKey,
    })
    if (handover.status !== 'ok') throw new Error(handover.status)
    const value = author.sign(handover.text)
    expect(verifier.verify(author.publicKey, handover.text, value)).toBe(true)
    expect(verifier.verify(next.publicKey, handover.text, value)).toBe(false)
    const elsewhere = appKeyHandoverText({
      packageName: '@example/other-apps',
      fromFingerprint: author.fingerprint,
      publicKey: next.publicKey,
    })
    if (elsewhere.status !== 'ok') throw new Error(elsewhere.status)
    expect(verifier.verify(author.publicKey, elsewhere.text, value)).toBe(false)
  })
})

describe('what a build manifest carries', () => {
  it('a signature, an author key and its handovers, and a manifest without them stays valid', () => {
    const { version, hostApi } = firstInput()
    const unsigned = { version, hostApi }
    expect(AppBuildManifestSchema.parse(unsigned)).toEqual(unsigned)
    const [fingerprint] = fingerprints
    if (fingerprint === undefined) throw new Error('no vectors')
    const signed = {
      ...unsigned,
      signature: { keyId: fingerprint.fingerprint, value: 'c2ln' },
      publicKey: fingerprint.publicKey,
      handovers: [
        { from: fingerprint.fingerprint, publicKey: fingerprint.publicKey, signature: 'c2ln' },
      ],
    }
    expect(AppBuildManifestSchema.parse(signed)).toEqual(signed)
    const half = { ...unsigned, signature: { keyId: 'run-1' } }
    expect(AppBuildManifestSchema.safeParse(half).success).toBe(false)
  })
})
