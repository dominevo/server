/**
 * The ONE rule for a post-login `next` target: a same-origin relative path.
 *
 * Two readers, one answer: admin-ui's `parseLoginNext` (the `/login?next=`
 * bounce and the `#next=` fragment of an SSO / browser-handoff return) and the
 * hub's browser handoff (`auth.createBrowserHandoff({ next })`, which lands the
 * browser on an addon page such as `/addon/<id>/…`). A path accepted by one side
 * and refused by the other would be an open-redirect seam, so both call this.
 */
export const LOGIN_NEXT_MAX_LENGTH = 2048

/** Encoded forms of the characters the plain checks refuse (`\`, `..`), any case. */
const ENCODED_TRICKS = /%5c|%2e%2e|%2e\.|\.%2e/i
/** ASCII control characters (CR/LF, NUL …). */
function hasControlChar(raw: string): boolean {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/** Validate a raw `next` into a same-origin relative path, or null. */
export function parseSameOriginNext(raw: string | null | undefined): string | null {
  if (!raw || raw.length > LOGIN_NEXT_MAX_LENGTH) return null
  if (!raw.startsWith('/')) return null
  if (raw.startsWith('//')) return null
  if (raw.includes('\\') || raw.includes('://') || raw.includes('..')) return null
  if (ENCODED_TRICKS.test(raw) || hasControlChar(raw)) return null
  // Never bounce back into the auth flow itself — that is a redirect loop.
  if (raw === '/login' || raw.startsWith('/login?') || raw.startsWith('/login/')) return null
  return raw
}
