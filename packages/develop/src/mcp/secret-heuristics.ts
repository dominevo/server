/**
 * Credential-looking keys and values, one definition for the places that need
 * it: the `api_call` input scan, the query-result redaction, the error text and
 * the tool argument log. A cap method's input has no per-field secret marker
 * (secret fields are declared on ADDON SETTINGS schemas, D787), so these are
 * heuristics, deliberately wide: a false hit costs a curated-tool detour, a
 * false miss puts a credential through an assistant's transcript.
 */
export const REDACTED_VALUE = '[SECRET]'

/** Substrings that mean a credential, in a key or in its words joined (`x-api-key` -> `xapikey`). */
const SECRET_SUBSTRING =
  /pass|secret|token|apikey|api_key|privatekey|private_key|credential|accesskey|authkey|psk|cookie|bearer|jwt|pwd|webhookurl|connectionstring|signature/i

/** Whole camelCase / snake_case / kebab-case words that mean a credential. */
const SECRET_WORDS: ReadonlySet<string> = new Set([
  'pin',
  'otp',
  'totp',
  'auth',
  'authorization',
  'cert',
  'certificate',
  'pem',
  'recovery',
  'session',
  'ssh',
  'dsn',
])

/** Words that make a following `code` a credential wherever it is used. */
const CODE_QUALIFIERS: ReadonlySet<string> = new Set(['pairing', 'verification'])

/** Method paths where a bare `code` is an authentication code. */
const AUTH_LIKE_PATH = /auth|login|totp|otp|passkey|credential|pair|enrol|session|verify/i

/** A content digest: plain hex of a standard digest length. Not a credential. */
const CONTENT_DIGEST =
  /^[0-9a-f]{32}$|^[0-9a-f]{40}$|^[0-9a-f]{56}$|^[0-9a-f]{64}$|^[0-9a-f]{96}$|^[0-9a-f]{128}$/i

/** A Subresource-Integrity digest, or the bare base64 of a sha256 / sha384 / sha512 digest. */
const SRI_DIGEST =
  /^sha(?:256|384|512)-[A-Za-z0-9+/]+={0,2}$|^[A-Za-z0-9+/]{43}=$|^[A-Za-z0-9+/]{64}$|^[A-Za-z0-9+/]{86}==$/

/** A trailing word that makes a key describe a credential rather than hold one (`signatureAlgorithm`). */
const DESCRIPTOR_WORDS: ReadonlySet<string> = new Set(['algorithm', 'alg', 'type', 'version'])

/** Keys ending in `key` that name an identifier, never a credential (`deviceKey`). */
const IDENTIFIER_KEYS: ReadonlySet<string> = new Set(
  ['deviceKey', 'deviceKeys', 'cacheKey', 'sortKey', 'modelKey', 'nodeKey', 'groupKey'].map((k) =>
    k.toLowerCase(),
  ),
)

/** The one key that is the gate's own handle, bound to the arguments. */
const GATE_HANDLE_KEY = 'confirm_token'

function words(key: string): readonly string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '')
}

/**
 * Does this key name a credential?
 *
 * `methodPath` lets a bare `code` count where it is an auth code. `value` lets a
 * `hash` key be judged: a plain hex digest of a standard length is a content
 * hash (a file or frame checksum) and passes; any other value under a `hash`
 * key (a bcrypt or argon2 string, an opaque token) is treated as a credential.
 * A `hash` key whose value is unknown is not flagged.
 */
export function isSecretKey(key: string, methodPath = '', value?: unknown): boolean {
  if (key === GATE_HANDLE_KEY) return false
  if (IDENTIFIER_KEYS.has(key.toLowerCase())) return false
  const parts = words(key)
  if (DESCRIPTOR_WORDS.has(parts.at(-1) ?? '')) return false
  if (SECRET_SUBSTRING.test(key) || SECRET_SUBSTRING.test(parts.join(''))) return true
  if (parts.some((w) => SECRET_WORDS.has(w))) return true
  if (parts.at(-1) === 'key') return true
  if (parts.at(-1) === 'code') {
    const qualifier = parts.at(-2)
    if (qualifier !== undefined && CODE_QUALIFIERS.has(qualifier)) return true
    if (AUTH_LIKE_PATH.test(methodPath) && (parts.length === 1 || /[a-z0-9]Code$/.test(key))) {
      return true
    }
  }
  if (parts.at(-1) === 'hash') return hashValueLooksSecret(value)
  return false
}

/** Every string under a `hash` key, at any depth, must be a content digest; anything else is a credential. */
function hashValueLooksSecret(value: unknown): boolean {
  if (typeof value === 'string') return !CONTENT_DIGEST.test(value) && !SRI_DIGEST.test(value)
  if (Array.isArray(value)) return value.some((v) => hashValueLooksSecret(v))
  if (value !== null && typeof value === 'object') {
    return Object.values(value).some((v) => hashValueLooksSecret(v))
  }
  return false
}

export interface ValuePattern {
  readonly name: string
  readonly pattern: RegExp
}

/** String values that carry a credential whatever key they sit under. */
export const VALUE_PATTERNS: readonly ValuePattern[] = [
  {
    name: 'url-with-credentials',
    pattern: /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i,
  },
  {
    name: 'jwt',
    pattern: /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/,
  },
  { name: 'bearer', pattern: /\bBearer\s+\S+/i },
  { name: 'basic', pattern: /\bBasic\s+[A-Za-z0-9+/]{8,}={0,2}/ },
  { name: 'bcrypt', pattern: /\$2[aby]\$\d{2}\$[./A-Za-z0-9]{20,}/ },
  { name: 'argon2', pattern: /\$argon2(?:id|i|d)\$/ },
  { name: 'pem', pattern: /-----BEGIN [A-Z ]*(?:KEY|CERTIFICATE)-----/ },
  { name: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{8,}/ },
  { name: 'sk-key', pattern: /\bsk-[A-Za-z0-9]{16,}/ },
  {
    name: 'github-token',
    pattern: /\b(?:gh[po]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})/,
  },
  { name: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'slack-token', pattern: /\bxox[abpr]-[A-Za-z0-9-]{8,}/ },
  {
    name: 'slack-webhook',
    pattern: /hooks\.slack\.com\/services\/[A-Za-z0-9/]+/i,
  },
  {
    name: 'url-secret-param',
    pattern: /[?&](?:token|key|sig|signature|access_token|api_key|apikey)=[^&\s]+/i,
  },
]

/** Does this string value carry a credential? */
export function isSecretValue(value: string): boolean {
  return VALUE_PATTERNS.some((p) => p.pattern.test(value))
}

/** Free text (an error message, a log line) with every credential-looking span replaced. */
export function redactSecretText(text: string): string {
  return VALUE_PATTERNS.reduce(
    (acc, p) => acc.replace(new RegExp(p.pattern.source, `${p.pattern.flags}g`), REDACTED_VALUE),
    text,
  )
}

/** Path of the first key or value at any depth that looks like a credential, or null. */
export function findSecretField(value: unknown, methodPath = '', prefix = ''): string | null {
  if (typeof value === 'string') return isSecretValue(value) ? `${prefix} (value)` : null
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      const hit = findSecretField(item, methodPath, `${prefix}[${String(i)}]`)
      if (hit !== null) return hit
    }
    return null
  }
  if (value === null || typeof value !== 'object') return null
  for (const [key, inner] of Object.entries(value)) {
    const here = prefix === '' ? key : `${prefix}.${key}`
    if (isSecretKey(key, methodPath, inner)) return here
    const hit = findSecretField(inner, methodPath, here)
    if (hit !== null) return hit
  }
  return null
}

/** A copy of `value` with every credential-keyed field and credential-looking string replaced. */
export function redactSecretLike(value: unknown, methodPath = ''): unknown {
  if (typeof value === 'string') return isSecretValue(value) ? REDACTED_VALUE : value
  if (Array.isArray(value)) return value.map((v) => redactSecretLike(v, methodPath))
  if (value === null || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value)) {
    // A boolean holds no credential: `hasSecret: true` says a secret exists, it is not one.
    const redact = typeof child !== 'boolean' && isSecretKey(key, methodPath, child)
    out[key] = redact ? REDACTED_VALUE : redactSecretLike(child, methodPath)
  }
  return out
}
