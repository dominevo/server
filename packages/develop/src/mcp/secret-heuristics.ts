/**
 * Credential-looking keys and values, one definition for the three places that
 * need it: the `api_call` input scan, the query-result redaction and the tool
 * argument log. A cap method's input has no per-field secret marker (secret
 * fields are declared on ADDON SETTINGS schemas, D787), so these are heuristics,
 * deliberately wide: a false hit costs a curated-tool detour, a false miss puts
 * a credential through an assistant's transcript.
 */
export const REDACTED_VALUE = '[SECRET]'

/** Substrings that mean a credential, anywhere in a key (case-insensitive). */
const SECRET_SUBSTRING =
  /pass|secret|token|apikey|api_key|privatekey|private_key|credential|accesskey|authkey|psk|cookie|bearer|jwt|pwd/i

/** Whole camelCase / snake_case words that mean a credential. */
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
])

/** Method paths where a bare `code` is an authentication code. */
const AUTH_LIKE_PATH = /auth|login|totp|otp|passkey|credential|pair|enrol|session|verify/i

/** The one key that is the gate's own handle, bound to the arguments. */
const GATE_HANDLE_KEY = 'confirm_token'

function words(key: string): readonly string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '')
}

/** Does this key name a credential? `methodPath` lets a bare `code` count where it is an auth code. */
export function isSecretKey(key: string, methodPath = ''): boolean {
  if (key === GATE_HANDLE_KEY) return false
  if (SECRET_SUBSTRING.test(key)) return true
  const parts = words(key)
  if (parts.some((w) => SECRET_WORDS.has(w))) return true
  if (key === 'key' || /[a-z0-9]Key$/.test(key) || key.endsWith('_key')) return true
  if ((key === 'code' || /[a-z0-9]Code$/.test(key)) && AUTH_LIKE_PATH.test(methodPath)) return true
  return false
}

const URL_WITH_CREDENTIALS = /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i
const JWT = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/
const BEARER = /\bBearer\s+\S+/i

/** Does this string value carry a credential (userinfo URL, JWT, bearer header)? */
export function isSecretValue(value: string): boolean {
  return URL_WITH_CREDENTIALS.test(value) || JWT.test(value) || BEARER.test(value)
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
    if (isSecretKey(key, methodPath)) return here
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
    out[key] = isSecretKey(key, methodPath) ? REDACTED_VALUE : redactSecretLike(child, methodPath)
  }
  return out
}
