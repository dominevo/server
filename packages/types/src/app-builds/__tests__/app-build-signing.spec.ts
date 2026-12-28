/** The vectors are the contract: whoever signs and whoever verifies an app build runs the same file. */
import { createPublicKey, type KeyObject, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { AppBuildSignatureSchema } from '../../capabilities/app-source.cap.js'
import * as client from '../../client.js'
import * as root from '../../index.js'
import { appBuildSigningText } from '../app-build-signing.js'
import { AppBuildManifestSchema } from '../app-builds.js'

const InputSchema = z.strictObject({
  addonId: z.string(),
  appId: z.string(),
  version: z.string(),
  hostApi: z.number(),
  nativeSha256: z.string().nullish(),
  webSha256: z.string().nullish(),
})

/** Strict all the way down: a private key, or any other field, does not get into this file unseen. */
const VectorsSchema = z.strictObject({
  about: z.string(),
  publicKeys: z.record(z.string(), z.base64().length(44)),
  texts: z.array(
    z.strictObject({
      name: z.string(),
      input: InputSchema,
      expected: z.discriminatedUnion('status', [
        z.strictObject({ status: z.literal('ok'), text: z.string() }),
        z.strictObject({ status: z.literal('unknown'), missing: z.array(z.string()) }),
        z.strictObject({ status: z.literal('refused'), field: z.string(), reason: z.string() }),
      ]),
    }),
  ),
  signatures: z.array(
    z.strictObject({
      name: z.string(),
      input: InputSchema,
      signature: AppBuildSignatureSchema.strict(),
      valid: z.boolean(),
    }),
  ),
})

const { publicKeys, texts, signatures } = VectorsSchema.parse(
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL('../app-build-signing-vectors.json', import.meta.url)),
      'utf8',
    ),
  ),
)

/** `null`: a key nobody named, whose signature is good for nothing. */
function publicKeyOf(keyId: string): KeyObject | null {
  const raw = publicKeys[keyId]
  if (raw === undefined) return null
  const x = Buffer.from(raw, 'base64').toString('base64url')
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' })
}

describe('appBuildSigningText', () => {
  it.each(texts)('$name', ({ input, expected }) => {
    expect(appBuildSigningText(input)).toEqual(expected)
  })

  it('is seven lines with nothing after the last', () => {
    const [first] = texts
    if (first === undefined) throw new Error('no vectors')
    const result = appBuildSigningText(first.input)
    if (result.status !== 'ok') throw new Error(result.status)
    expect(result.text.split('\n')).toEqual([
      'dominevo-app-build/1',
      first.input.addonId,
      first.input.appId,
      first.input.version,
      String(first.input.hostApi),
      first.input.nativeSha256,
      first.input.webSha256,
    ])
  })

  it.each([
    ['addonId', 'null'],
    ['appId', '7'],
    ['version', '["1.0.0"]'],
    ['nativeSha256', `["${'a'.repeat(64)}"]`],
    ['webSha256', '0'],
  ])('refuses %s when the JSON holds %s', (field, json) => {
    const [first] = texts
    if (first === undefined) throw new Error('no vectors')
    const input = { ...first.input, [field]: JSON.parse(json) }
    expect(appBuildSigningText(input)).toEqual({ status: 'refused', field, reason: 'not-a-string' })
  })

  it('refuses an id that is not there', () => {
    const [first] = texts
    if (first === undefined) throw new Error('no vectors')
    const input = { ...first.input, addonId: JSON.parse('{}').addonId }
    const expected = { status: 'refused', field: 'addonId', reason: 'not-a-string' }
    expect(appBuildSigningText(input)).toEqual(expected)
  })

  it('is the same function for a client bundle and for the hub', () => {
    expect(client.appBuildSigningText).toBe(appBuildSigningText)
    expect(root.appBuildSigningText).toBe(appBuildSigningText)
  })
})

describe('the signature over that text', () => {
  it.each(signatures)('$name', ({ input, signature, valid }) => {
    const result = appBuildSigningText(input)
    if (result.status !== 'ok') throw new Error(result.status)
    const key = publicKeyOf(signature.keyId)
    const text = Buffer.from(result.text, 'utf8')
    const accepted = key !== null && verify(null, text, key, Buffer.from(signature.value, 'base64'))
    expect(accepted).toBe(valid)
  })

  it('travels in the build manifest, and a manifest without one stays valid', () => {
    const [signed] = signatures
    if (signed === undefined) throw new Error('no vectors')
    const { version, hostApi } = signed.input
    const unsigned = { version, hostApi }
    expect(AppBuildManifestSchema.parse(unsigned)).toEqual(unsigned)
    const withSignature = { ...unsigned, signature: signed.signature }
    expect(AppBuildManifestSchema.parse(withSignature)).toEqual(withSignature)
    const half = { ...unsigned, signature: { keyId: 'vectors-1' } }
    expect(AppBuildManifestSchema.safeParse(half).success).toBe(false)
  })
})
