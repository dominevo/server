/** The vectors are the contract: the hub that signs and every app that verifies run the same file. */
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  verify,
  webcrypto,
} from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  HubKeyFingerprintSchema,
  HubKeyIdSchema,
  HubProofQuerySchema,
  HubProofSchema,
  HubPublicIdentitySchema,
  hubAddressReach,
  hubProofText,
  hubProofViaFits,
} from '../auth/hub-proof.js'
import * as client from '../client.js'
import * as root from '../index.js'

const AskedSchema = z.strictObject({ origin: z.string(), nonce: z.string() })
const KeySchema = z.strictObject({
  keyId: HubKeyIdSchema,
  fingerprint: HubKeyFingerprintSchema,
  publicKeySpki: z.string(),
})
/** The answer as the text that arrives; there only when it has a field twice. */
const RawSchema = z.string().optional()
const VectorSchema = z.discriminatedUnion('verifies', [
  z.strictObject({
    name: z.string(),
    key: z.string(),
    asked: AskedSchema,
    /** `note` stands for the field an app does not know. */
    answer: HubProofSchema.extend({ note: z.string().optional() }).strict(),
    raw: RawSchema,
    text: z.string(),
    textSha256: z.string(),
    verifies: z.literal(true),
    accept: z.boolean(),
  }),
  z.strictObject({
    name: z.string(),
    key: z.string(),
    asked: AskedSchema,
    answer: z.record(z.string(), z.union([z.string(), z.number()])),
    raw: RawSchema,
    verifies: z.literal(false),
    accept: z.literal(false),
  }),
])
/** Strict all the way down: a private key, or any other field, does not get into this file unseen. */
const VectorsSchema = z.strictObject({
  about: z.string(),
  publicKeys: z.record(z.string(), KeySchema),
  proofs: z.array(VectorSchema),
  origins: z.strictObject({ accepted: z.array(z.string()), refused: z.array(z.string()) }),
})
type Vector = z.infer<typeof VectorSchema>

const { publicKeys, proofs, origins } = VectorsSchema.parse(
  JSON.parse(
    readFileSync(fileURLToPath(new URL('../auth/hub-proof-vectors.json', import.meta.url)), 'utf8'),
  ),
)

/** Is what is kept in the one form of a key? Both libraries take other forms too. */
function isInForm(vector: Vector): boolean {
  const { publicKeySpki } = HubPublicIdentitySchema.shape
  return publicKeySpki.safeParse(publicKeys[vector.key]?.publicKeySpki).success
}

/** `null` when no key can be made of what is kept: then nothing holds. */
function nodeKeyOf(vector: Vector): KeyObject | null {
  if (!isInForm(vector)) return null
  try {
    return createPublicKey({ key: spkiOf(vector), type: 'spki', format: 'der' })
  } catch {
    return null
  }
}

async function webKeyOf(vector: Vector): Promise<webcrypto.CryptoKey | null> {
  if (!isInForm(vector)) return null
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256' }
  return webcrypto.subtle
    .importKey('spki', spkiOf(vector), algorithm, false, ['verify'])
    .catch(() => null)
}

function spkiOf(vector: Vector): Buffer {
  const key = publicKeys[vector.key]
  if (key === undefined) throw new Error(`no key ${vector.key}`)
  return Buffer.from(key.publicKeySpki, 'base64url')
}

interface Signed {
  readonly text: Buffer
  readonly signature: Buffer
}

/** The text an app builds: from what it asked, never from what the answer says it was asked. */
function signedOf({ asked, answer }: Vector): Signed | null {
  const proof = HubProofSchema.safeParse(answer)
  if (!proof.success) return null
  const { keyId, ts, via, sig } = proof.data
  return {
    text: Buffer.from(hubProofText({ ...asked, keyId, ts, via })),
    signature: Buffer.from(sig, 'base64url'),
  }
}

describe('hub proof vectors', () => {
  it.each(proofs)('$name: verifies = $verifies (node)', (vector) => {
    const signed = signedOf(vector)
    const key = nodeKeyOf(vector)
    const verified =
      signed !== null &&
      key !== null &&
      verify('sha256', signed.text, { key, dsaEncoding: 'ieee-p1363' }, signed.signature)
    expect(verified).toBe(vector.verifies)
  })

  it.each(proofs)('$name: verifies = $verifies (WebCrypto)', async (vector) => {
    const signed = signedOf(vector)
    const key = await webKeyOf(vector)
    const verified =
      signed !== null &&
      key !== null &&
      (await webcrypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        signed.signature,
        signed.text,
      ))
    expect(verified).toBe(vector.verifies)
  })

  it('of the keys only two cannot be used: off the curve, and compressed', async () => {
    for (const vector of proofs) {
      const isKey = vector.key !== 'off-curve' && vector.key !== 'compressed'
      expect(nodeKeyOf(vector) !== null, vector.name).toBe(isKey)
      expect((await webKeyOf(vector)) !== null, vector.name).toBe(isKey)
    }
  })

  it('of a field that comes twice the last counts', () => {
    const twice = proofs.filter((vector) => vector.raw !== undefined)
    expect(twice).toHaveLength(2)
    expect(new Set(twice.map((vector) => vector.verifies))).toEqual(new Set([true, false]))
    for (const { name, raw = '', answer } of twice) {
      expect(JSON.parse(raw), name).toEqual(answer)
      expect(raw.match(/"via":/g), name).toHaveLength(2)
    }
  })

  it('a field that is not known changes nothing, and is dropped', () => {
    const [vector] = proofs.filter(({ answer }) => 'note' in answer)
    expect(vector?.accept).toBe(true)
    expect(HubProofSchema.parse(vector?.answer)).not.toHaveProperty('note')
  })

  it('an app uses the address when the signature holds and the way in fits: `accept`', () => {
    const good = proofs.filter((vector) => vector.verifies)
    for (const vector of good) {
      const fits = hubProofViaFits(vector.asked.origin, vector.answer.via)
      expect(fits, vector.name).toBe(vector.accept)
    }
    const refused = good.filter((vector) => !vector.accept).map((vector) => vector.answer.via)
    expect(new Set(refused)).toEqual(new Set(['proxy', 'vpn', 'other']))
  })

  it('the time decides nothing: a proof holds whatever the clock of the hub says', () => {
    const years = proofs.flatMap((v) =>
      v.verifies && v.accept ? [new Date(v.answer.ts).getUTCFullYear()] : [],
    )
    expect(Math.min(...years)).toBeLessThan(2010)
    expect(Math.max(...years)).toBeGreaterThan(2090)
    expect(root).not.toHaveProperty('HUB_PROOF_MAX_SKEW_MS')
  })

  it('the signed text is the one in the file, byte for byte', () => {
    for (const vector of proofs) {
      if (!vector.verifies) continue
      const { keyId, ts, via } = vector.answer
      const text = hubProofText({ ...vector.asked, keyId, ts, via })
      expect(text, vector.name).toBe(vector.text)
      expect(createHash('sha256').update(text).digest('hex')).toBe(vector.textSha256)
    }
  })

  it('a fingerprint is the SHA-256 of the key, and the key id its first 16 digits', () => {
    for (const key of Object.values(publicKeys)) {
      const spki = Buffer.from(key.publicKeySpki, 'base64url')
      expect(createHash('sha256').update(spki).digest('hex')).toBe(key.fingerprint)
      expect(key.fingerprint.startsWith(key.keyId)).toBe(true)
    }
  })
})

describe('what an origin is to an app', () => {
  it.each([
    ['http://192.168.10.20:4480', 'home'],
    ['https://10.1.2.3', 'home'],
    ['https://172.31.0.1', 'home'],
    ['https://172.32.0.1', 'public'],
    ['https://[fd00:1234::20]:4443', 'home'],
    ['https://[fe80::1]', 'home'],
    ['https://[::ffff:cb00:7114]', 'home'],
    ['https://hub.local', 'home'],
    ['https://hub.local.', 'home'],
    ['https://hub', 'home'],
    ['http://hub.example.com', 'home'],
    ['http://203.0.113.20:4480', 'home'],
    ['http://[2001:db8::20]:4480', 'home'],
    ['http://100.64.10.20:4480', 'mesh'],
    ['https://100.127.0.1', 'mesh'],
    ['https://100.128.0.1', 'public'],
    ['https://[fd7a:115c:a1e0::20]', 'mesh'],
    ['http://hub.tail-abc.ts.net', 'mesh'],
    ['https://hub.tail-abc.ts.net', 'public'],
    ['https://hub.example.com:4443', 'public'],
    ['https://203.0.113.20:4443', 'public'],
    ['https://[2001:db8::20]:4443', 'public'],
    ['https://hub.example.com/', null],
    ['hub.example.com', null],
  ])('%s is %s', (origin, reach) => {
    expect(hubAddressReach(origin)).toBe(reach)
  })

  it.each(origins.refused)('%j is nothing: it is not in the one spelling', (origin) => {
    expect(hubAddressReach(origin)).toBeNull()
  })

  it.each([
    ...origins.accepted,
    'https://hub.example.com:0',
    'https://hub.example.com:65535',
    'https://hub.example.com:65536',
    'https://hub.example.com:04443',
    'http://hub.example.com:443',
    'https://hub.example.com:80',
    'https://hub.example.com:',
    'https://hub_1.example.com.',
    'https://hub example.com',
    'https://hub%2eexample.com',
    'https://192.168.10.256',
    'https://192.168.10',
    'https://192.168.10.20.',
    'https://0x7f.1',
    'https://hub.0x7f',
    'https://[::]',
    'https://[::1]',
    'https://[1::]',
    'https://[0:0:0:0:0:0:0:1]',
    'https://[fd00:0:1:2:3:4:5:6]',
    'https://[fd00::1:2:3:4:5:6]',
    'https://[fd00:0:0:1:2:3:4:5]',
    'https://[fd00::1:0:0:2:3]',
    'https://[fd00:0:0:1::2]',
    'https://[fd00:0:0:1::2:3]',
    'https://[fd00:1:2::0:0:0]',
    'https://[fd00::0:1]',
    'https://[fd00::01]',
    'https://[fd00::1::2]',
    'https://[fd00:1:2:3:4:5:6]',
    'https://[fd00:1:2:3:4:5:6:7:8]',
    'https://[fd00:12345::1]',
    'https://[::ffff:192.0.2.1]',
    'https://[fd00::1',
    'https://fd00::1',
  ])('has something to say of %s exactly when `URL` writes it so', (origin) => {
    const isCanonical = HubProofQuerySchema.shape.o.safeParse(origin).success
    expect(hubAddressReach(origin) !== null).toBe(isCanonical)
  })

  it('nothing fits an origin that cannot be read', () => {
    expect(hubProofViaFits('https://hub.example.com/', 'lan')).toBe(false)
  })
})

describe('the public key', () => {
  const { publicKeySpki } = HubPublicIdentitySchema.shape
  const good = publicKeys['vectors-1']?.publicKeySpki ?? ''

  it('is the 91 bytes of a P-256 key with an uncompressed point, in one spelling', () => {
    expect(publicKeySpki.safeParse(good).success).toBe(true)
    expect(Buffer.from(good, 'base64url')).toHaveLength(91)
    const der = Buffer.from(good, 'base64url')
    const other = (at: number, value: number): string => {
      const bytes = Buffer.from(der)
      bytes[at] = value
      return bytes.toString('base64url')
    }
    const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey
    for (const bad of [
      '',
      publicKeys.compressed?.publicKeySpki,
      p384.export({ type: 'spki', format: 'der' }).toString('base64url'),
      other(26, 0x06),
      other(22, 0x06),
      good.slice(0, -1),
      `${good}A`,
      `${good}\n`,
      `${good.slice(0, -1)}B`,
      der.toString('base64'),
    ]) {
      expect(publicKeySpki.safeParse(bad).success, bad).toBe(false)
    }
  })
})

describe('hub proof request', () => {
  const n = 'A'.repeat(43)

  it.each(origins.accepted)('takes the origin %j', (o) => {
    expect(HubProofQuerySchema.safeParse({ n, o }).success).toBe(true)
  })

  it.each(origins.refused)('refuses %j', (o) => {
    expect(HubProofQuerySchema.safeParse({ n, o }).success).toBe(false)
  })

  it('takes a nonce of 32 bytes in base64url and nothing else', () => {
    const o = 'https://hub.example.com'
    for (const bad of [
      '',
      'A'.repeat(42),
      'A'.repeat(44),
      `${'A'.repeat(42)}=`,
      `${'A'.repeat(42)}+`,
      `${n}\n`,
    ]) {
      expect(HubProofQuerySchema.safeParse({ n: bad, o }).success, bad).toBe(false)
    }
    expect(HubProofQuerySchema.safeParse({ n: [n, n], o }).success).toBe(false)
    expect(HubProofQuerySchema.safeParse({ o }).success).toBe(false)
  })

  it('takes the longest host name there is, and no longer origin', () => {
    const host = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`
    expect(host).toHaveLength(253)
    expect(HubProofQuerySchema.safeParse({ n, o: `https://${host}:65535` }).success).toBe(true)
    expect(HubProofQuerySchema.safeParse({ n, o: `https://${host}e:65535` }).success).toBe(false)
  })
})

it('is exported to the hub and to the apps', () => {
  expect(root.hubProofText).toBe(hubProofText)
  expect(client.hubProofText).toBe(hubProofText)
})
