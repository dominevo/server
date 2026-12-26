/**
 * Three-way classification of an address, driving the per-session ICE policy
 * and every answer that is only for the home network:
 *   - `'lan'`    — private / loopback / link-local (RFC1918, 127/8, fe80::,
 *                  fc00::/7 generic ULA). Low-latency direct host/srflx path.
 *   - `'vpn'`    — Tailscale overlay: 100.64.0.0/10 CGNAT (v4) or
 *                  fd7a:115c:a1e0::/48 ULA (v6). A client that reached the hub
 *                  on the hub's OWN tailscale address arrives on this overlay.
 *                  Both peers sit on the overlay and are mutually reachable, so
 *                  a direct host↔host pair wins ICE with native (non-re-encoded)
 *                  media — forcing a relay would be strictly worse.
 *   - `'remote'` — anything else (public / CGNAT-4G / internet). Can typically
 *                  only offer a relay candidate → wants a relay↔relay path.
 *
 * Tailscale ranges (source: Tailscale docs, "Tailscale IP addresses" —
 * https://tailscale.com/kb/1015/100.x-addresses): IPv4 is the CGNAT block
 * 100.64.0.0/10; IPv6 is the ULA prefix fd7a:115c:a1e0::/48. Generic ULA
 * (any other fc00::/7 address) stays `'lan'`.
 */
export type ClientClass = 'lan' | 'vpn' | 'remote'

/**
 * Classify a single already-normalised IP literal. Null / unparseable →
 * `'lan'` (the safe default that keeps the low-latency direct path).
 */
export function ipClass(ip: string | null): ClientClass {
  if (!ip) return 'lan'
  if (ip.includes(':')) {
    if (isTailscaleIpv6(ip)) return 'vpn'
    if (isPrivateIpv6(ip)) return 'lan'
    return 'remote'
  }
  if (isIpv4(ip)) {
    if (isTailscaleIpv4(ip)) return 'vpn'
    if (isPrivateIpv4(ip)) return 'lan'
    return 'remote'
  }
  // Not a recognisable IP literal — be conservative, treat as LAN.
  return 'lan'
}

function isIpv4(ip: string): boolean {
  const parts = ip.split('.')
  if (parts.length !== 4) return false
  return parts.every((p) => {
    if (!/^\d{1,3}$/.test(p)) return false
    const n = Number.parseInt(p, 10)
    return n >= 0 && n <= 255
  })
}

/** 100.64.0.0/10 — Tailscale CGNAT overlay (100.64.0.0 – 100.127.255.255). */
function isTailscaleIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10))
  const [a, b] = parts
  if (a === undefined || b === undefined) return false
  return a === 100 && b >= 64 && b <= 127
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10))
  const [a, b] = parts
  if (a === undefined || b === undefined) return false
  if (a === 10) return true // 10.0.0.0/8
  if (a === 127) return true // 127.0.0.0/8 loopback
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
  if (a === 192 && b === 168) return true // 192.168.0.0/16
  if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local
  return false
}

/**
 * fd7a:115c:a1e0::/48 — Tailscale IPv6 ULA overlay (source: Tailscale docs).
 * A strict subset of fc00::/7; checked BEFORE the generic-ULA test so a
 * tailnet client on the hub's own v6 address classifies `'vpn'`, not `'lan'`.
 */
function isTailscaleIpv6(ip: string): boolean {
  return ip.toLowerCase().startsWith('fd7a:115c:a1e0:')
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase()
  if (lower === '::1') return true // loopback
  if (lower === '::') return true // unspecified
  if (lower.startsWith('fe80')) return true // fe80::/10 link-local
  // fc00::/7 unique-local — covers fc.. and fd..
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true
  return false
}
