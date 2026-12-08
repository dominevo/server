import { isIP } from 'node:net'

const PRIVATE_SUFFIXES = ['.local', '.localhost', '.internal', '.lan', '.home.arpa'] as const

/**
 * The hub POSTs a credential to the relay address the phone names, so the address must be a
 * public https host: no plain http, no embedded credentials, no IP literal, no local name.
 * (A DNS name that resolves to a private address is not caught here.)
 */
export function isAcceptableRelayUrl(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  if (url.username !== '' || url.password !== '') return false
  const host = url.hostname.toLowerCase()
  if (host === '' || host === 'localhost') return false
  if (isIP(host.replace(/^\[|\]$/g, '')) !== 0) return false
  if (!host.includes('.')) return false
  return !PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))
}
