import type { WireguardRouteConfig } from '@dominevo/types'

/** A WireGuard route's configuration with its private key: the material one tunnel child needs. */
export interface WireguardMaterial extends WireguardRouteConfig {
  readonly privateKey: string
}

export const WIREGUARD_DEFAULT_MTU = 1280

const KEY_RE = /^[A-Za-z0-9+/]{43}=$/
const CIDR_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-fA-F:]+)\/\d{1,3}$/
const ENDPOINT_RE = /^[A-Za-z0-9.\-[\]:]+:\d{1,5}$/
const DNS_RE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-fA-F:]+)$/

/** Reject a field before it can reach a config file. The message never echoes the value. */
function check(ok: boolean, field: string): void {
  if (!ok) throw new Error(`Invalid WireGuard ${field}`)
}

/** Validate the non-secret fields of a WireGuard route (the editor calls this on save). */
export function assertValidWireguardConfig(config: WireguardRouteConfig): void {
  check(KEY_RE.test(config.publicKey), 'public key')
  check(CIDR_RE.test(config.address), 'address (expected CIDR, e.g. 10.5.0.2/32)')
  check(ENDPOINT_RE.test(config.endpoint), 'endpoint (expected host:port)')
  const endpointPort = Number(config.endpoint.slice(config.endpoint.lastIndexOf(':') + 1))
  check(endpointPort >= 1 && endpointPort <= 65535, 'endpoint port')
  check(DNS_RE.test(config.dns), 'DNS address')
  check(Number.isInteger(config.mtu) && config.mtu >= 576 && config.mtu <= 1500, 'MTU')
}

/** Validate the private key shape (the value is never echoed). */
export function assertValidPrivateKey(privateKey: string): void {
  check(KEY_RE.test(privateKey), 'private key')
}

/** Validate every field that is written to the wireproxy config (it is line-oriented: no injection). */
export function assertValidWireguard(material: WireguardMaterial): void {
  assertValidPrivateKey(material.privateKey)
  assertValidWireguardConfig(material)
}

/**
 * wireproxy configuration for one route. Contains the private key: write it only to a 0600 temp
 * file, never to a log, env var or argv.
 */
export function renderWireproxyConfig(material: WireguardMaterial, socksPort: number): string {
  assertValidWireguard(material)
  check(Number.isInteger(socksPort) && socksPort >= 1 && socksPort <= 65535, 'SOCKS port')
  return [
    '[Interface]',
    `Address = ${material.address}`,
    `PrivateKey = ${material.privateKey}`,
    `DNS = ${material.dns}`,
    `MTU = ${material.mtu}`,
    '',
    '[Peer]',
    `PublicKey = ${material.publicKey}`,
    `Endpoint = ${material.endpoint}`,
    'AllowedIPs = 0.0.0.0/0, ::/0',
    'PersistentKeepalive = 25',
    '',
    '[Socks5]',
    `BindAddress = 127.0.0.1:${socksPort}`,
    '',
  ].join('\n')
}

/** Remove every occurrence of the given secrets from a piece of text. */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  return secrets
    .filter((s) => s.length > 0)
    .reduce((acc, secret) => acc.split(secret).join('[redacted]'), text)
}
