/**
 * The proof of a hub (D1313): the wire contract shared by the hub and every app.
 *
 * Before an app sends a credential to an address, it asks `GET /api/hub-proof` there and checks the
 * answer under the public key it keeps for that hub. The two sides call {@link hubProofText} for the
 * bytes that are signed, and both run `hub-proof-vectors.json`: a signature holds only while they
 * agree on every byte.
 *
 * ## The request
 *
 * `GET /api/hub-proof?n=<nonce>&o=<origin>`
 *
 *  - `n`: 32 random bytes, base64url without padding (43 characters).
 *  - `o`: the origin the app dialled, percent-encoded, as `new URL(x).origin` writes it: lower case,
 *    no default port, no slash at the end. Another spelling is refused, never corrected.
 *
 * An app follows no redirect. Anything but a 200 from the origin it dialled is a refusal.
 *
 * ## The nonce
 *
 * It is what makes an answer fresh. Every request has its own, from the random generator of the
 * system. An app uses it for one answer, and drops it a few seconds after it asked, by a timer of its
 * own that does not follow the clock.
 *
 * ## What an app checks
 *
 *  1. the answer parses with {@link HubProofSchema};
 *  2. `sig` verifies under the key kept for THIS hub, over the text made from the origin and the nonce
 *     the app sent (the answer repeats neither);
 *  3. `via` fits the origin, {@link hubProofViaFits}:
 *
 *     | Origin | `via` |
 *     | --- | --- |
 *     | home: a private address, a local-only name; over `http`, whatever is not of the mesh | `lan` |
 *     | mesh: an address of the mesh; over `http`, a `.ts.net` name | `lan`, `vpn` |
 *     | public: over `https`, every other address and name | any |
 *
 *  4. the nonce is one that the app still waits for.
 *
 * Anything else, a refusal and a 404 included, means that no credential goes to that address.
 *
 * `ts` is the hub's clock. It is signed, and it decides nothing: an app logs a large difference and
 * goes on.
 *
 * ## The signature
 *
 * ECDSA on P-256 with SHA-256 over the UTF-8 bytes of the text, as the 64 bytes `r || s` (the form of
 * WebCrypto and CryptoKit, not DER), base64url without padding (86 characters). `s` may be in the
 * upper half of its range.
 *
 * The public key has one form too: 91 bytes of DER, the point uncompressed. An app keeps no other, and
 * takes the key only from an answer that parses with {@link HubPublicIdentitySchema}.
 */
import { z } from 'zod'
import { hubOriginParts } from './hub-origin-parts.js'

export const HUB_PROOF_PATH = '/api/hub-proof'
export const HUB_IDENTITY_PATH = '/api/hub-identity'

/** First line of the signed text: what is signed, and the version of the format. */
export const HUB_PROOF_MESSAGE_VERSION = 'dominevo-hub-proof-v1'

/** The longest origin a hub answers for: a host name of 253 characters, a scheme and a port. */
export const HUB_PROOF_MAX_ORIGIN_LENGTH = 267

/**
 * How the caller reached the hub, as the hub saw it: directly from a home address, directly from a
 * mesh address, through a proxy, or directly from any other address.
 */
export const HubProofViaSchema = z.enum(['lan', 'vpn', 'proxy', 'other'])
export type HubProofVia = z.infer<typeof HubProofViaSchema>

/** The first 16 hex digits of the fingerprint. */
export const HubKeyIdSchema = z.string().regex(/^[0-9a-f]{16}$/)
/** SHA-256 of the public key (SubjectPublicKeyInfo, DER), 64 lower-case hex digits: what an app keeps. */
export const HubKeyFingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/)

/**
 * The one form of the public key: a P-256 key as SubjectPublicKeyInfo, DER, with an uncompressed point
 * (91 bytes), in base64url without padding (122 characters). It begins with the same 27 bytes in every
 * key. Whether the point is on the curve is for the library that verifies.
 */
const HubPublicKeySpkiSchema = z
  .string()
  .regex(/^MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE[A-Za-z0-9_-]{85}[AQgw]$/)

export const HubProofQuerySchema = z.object({
  n: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  o: z.string().min(1).max(HUB_PROOF_MAX_ORIGIN_LENGTH).refine(isCanonicalOrigin),
})
export type HubProofQuery = z.infer<typeof HubProofQuerySchema>

export const HubProofSchema = z.object({
  v: z.literal(1),
  keyId: HubKeyIdSchema,
  alg: z.literal('ES256'),
  /** Milliseconds since 1970 on the hub's clock. */
  ts: z.number().int().positive(),
  via: HubProofViaSchema,
  sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
})
export type HubProof = z.infer<typeof HubProofSchema>

/** Why there is no proof. For a log line and a message; every one of them means "send nothing here". */
export const HubProofRefusalReasonSchema = z.enum([
  /** 400: `n` or `o` is missing or not in the one accepted form. */
  'bad-request',
  /** 400, to a caller at home only: the hub does not know this address as its own. */
  'not-my-address',
  /** 403: the hub does not speak for this address to a caller who arrived this way. */
  'wrong-way-in',
  /** 429, with `Retry-After`. */
  'rate-limited',
  /** 503: the hub is starting, or does not know its addresses yet. */
  'not-ready',
  /** 503: the keychain does not give the key now. */
  'identity-unavailable',
])
export type HubProofRefusalReason = z.infer<typeof HubProofRefusalReasonSchema>

/** The one shape of every refusal of both routes. */
export const HubProofRefusalSchema = z.object({
  v: z.literal(1),
  error: HubProofRefusalReasonSchema,
})
export type HubProofRefusal = z.infer<typeof HubProofRefusalSchema>

/**
 * `GET /api/hub-identity`: the public key. `auth.getHubIdentity` answers {@link SignedInHubIdentitySchema}. An app
 * that holds a fingerprint (from a QR code) checks the key against it before it uses the key.
 */
export const HubPublicIdentitySchema = z.object({
  v: z.literal(1),
  keyId: HubKeyIdSchema,
  alg: z.literal('ES256'),
  publicKeySpki: HubPublicKeySpkiSchema,
  /**
   * Keys this hub had before. A statement of the hub, not a proof: it changes only what a message
   * says. Only a caller at home, on the mesh or signed in is told; absent means "not told".
   */
  retired: z
    .array(z.object({ keyId: HubKeyIdSchema }))
    .readonly()
    .optional(),
})
export type HubPublicIdentity = z.infer<typeof HubPublicIdentitySchema>

/** The answer of `auth.getHubIdentity`, for a signed-in caller only. */
export const SignedInHubIdentitySchema = HubPublicIdentitySchema.extend({
  /**
   * Do calls from home reach this hub through its gateway? The hub says what it saw since it started:
   * `true`, they came through the gateway and none directly; `false`, one came directly. Absent: it
   * has seen none. It describes the network of the hub, for a choice of its owner, and is no proof of
   * anything.
   */
  homeThroughGateway: z.boolean().optional(),
})
export type SignedInHubIdentity = z.infer<typeof SignedInHubIdentitySchema>

/** Is this an http(s) origin, written exactly as `URL.origin` writes it? */
function isCanonicalOrigin(value: string): boolean {
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value
  } catch {
    return false
  }
}

export interface HubProofTextInput {
  readonly origin: string
  readonly nonce: string
  readonly keyId: string
  readonly ts: number
  readonly via: HubProofVia
}

/**
 * The text a proof signs: six lines joined by a line feed, none at the end.
 *
 *   dominevo-hub-proof-v1
 *   <origin>
 *   <nonce>
 *   <keyId>
 *   <ts>       decimal digits
 *   <via>
 */
export function hubProofText(input: HubProofTextInput): string {
  return [
    HUB_PROOF_MESSAGE_VERSION,
    input.origin,
    input.nonce,
    input.keyId,
    String(input.ts),
    input.via,
  ].join('\n')
}

export type HubAddressReach = 'home' | 'mesh' | 'public'

/** The ways in that fit an address, for the app that judges an answer. */
const FITTING: Readonly<Record<HubAddressReach, ReadonlySet<HubProofVia>>> = {
  home: new Set<HubProofVia>(['lan']),
  mesh: new Set<HubProofVia>(['lan', 'vpn']),
  public: new Set<HubProofVia>(HubProofViaSchema.options),
}

function reachOfIpv4(ip: string): HubAddressReach {
  const [a = 0, b = 0] = ip.split('.').map(Number)
  if (a === 100 && b >= 64 && b <= 127) return 'mesh'
  const isHome =
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  return isHome ? 'home' : 'public'
}

function reachOfIpv6(ip: string): HubAddressReach {
  if (ip.startsWith('fd7a:115c:a1e0:')) return 'mesh'
  return /^[23][0-9a-f]{3}:/.test(ip) ? 'public' : 'home'
}

function reachOfHost(host: string, isHttps: boolean): HubAddressReach {
  if (host.startsWith('[')) return reachOfIpv6(host.slice(1, -1))
  if (/^\d+(\.\d+){3}$/.test(host)) return reachOfIpv4(host)
  const name = host.replace(/\.$/, '')
  const isLocalOnly =
    !name.includes('.') || /\.(local|lan|home\.arpa|internal|localdomain)$/.test(name)
  if (isLocalOnly) return 'home'
  return !isHttps && name.endsWith('.ts.net') ? 'mesh' : 'public'
}

/** What an origin is to the app that dialled it; `null` when it is not in its one spelling. */
export function hubAddressReach(origin: string): HubAddressReach | null {
  const parts = hubOriginParts(origin)
  if (parts === null) return null
  const reach = reachOfHost(parts.host, parts.isHttps)
  return reach === 'public' && !parts.isHttps ? 'home' : reach
}

/** Does `via` fit the origin the app dialled? The table is at the head of this file, point 3. */
export function hubProofViaFits(origin: string, via: HubProofVia): boolean {
  const reach = hubAddressReach(origin)
  return reach !== null && FITTING[reach].has(via)
}
