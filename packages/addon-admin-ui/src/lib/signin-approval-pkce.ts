/**
 * PKCE for cross-device sign-in approval (planning#895): the verifier is made
 * here and never leaves this screen; only its S256 challenge is sent.
 */
export interface PkcePair {
  readonly verifier: string
  readonly challenge: string
}

function base64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** `null` when the browser has no `crypto.subtle` (a plain-HTTP origin): the caller shows the hint. */
export async function createPkcePair(): Promise<PkcePair | null> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return null
  const verifier = base64Url(globalThis.crypto.getRandomValues(new Uint8Array(32)))
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: base64Url(new Uint8Array(digest)) }
}
