import type { NordPreset, NordTarget } from '@dominevo/types'

const API = 'https://api.nordvpn.com/v1'
const WIREGUARD_PORT = 51820

interface NordServer {
  readonly hostname: string
  readonly station: string
  readonly load: number
  readonly status: string
  readonly technologies: ReadonlyArray<{
    readonly identifier: string
    readonly metadata: ReadonlyArray<{ readonly name: string; readonly value: string }>
  }>
}

interface NordCountry {
  readonly id: number
  readonly code: string
  readonly name: string
}

/** `ch443.nordvpn.com` -> `CH`. The provider spells the United Kingdom `uk`. */
export function countryCodeFromHostname(hostname: string): string | undefined {
  const match = /^([a-z]{2})\d+\./i.exec(hostname.trim())
  const code = match?.[1]?.toUpperCase()
  if (code === undefined) return undefined
  return code === 'UK' ? 'GB' : code
}

export function findCountryId(
  countries: readonly NordCountry[],
  wanted: string,
): number | undefined {
  const w = wanted.trim().toLowerCase()
  if (w === '') return undefined
  return countries.find((c) => c.code.toLowerCase() === w || c.name.toLowerCase() === w)?.id
}

function wireguardKey(server: NordServer): string | undefined {
  if (server.status !== 'online') return undefined
  const tech = server.technologies.find((t) => t.identifier === 'wireguard_udp')
  return tech?.metadata.find((m) => m.name === 'public_key')?.value
}

/** The named server, or the least-loaded online WireGuard one. */
export function pickNordServer(
  servers: readonly NordServer[],
  wantedHost: string | undefined,
): NordPreset | undefined {
  const usable = servers.filter((s) => wireguardKey(s) !== undefined)
  const chosen =
    wantedHost !== undefined
      ? usable.find((s) => s.hostname.toLowerCase() === wantedHost.trim().toLowerCase())
      : [...usable].sort((a, b) => a.load - b.load)[0]
  const publicKey = chosen === undefined ? undefined : wireguardKey(chosen)
  if (chosen === undefined || publicKey === undefined) return undefined
  return { hostname: chosen.hostname, endpoint: `${chosen.station}:${WIREGUARD_PORT}`, publicKey }
}

/** Fetches a JSON document. Injected so the lookup is testable without the network. */
export type JsonFetch = (url: string) => Promise<unknown>

export const defaultJsonFetch: JsonFetch = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`the server list answered HTTP ${res.status}`)
  return res.json()
}

function asArray(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`unexpected answer from the server list (${what})`)
  return value
}

function isCountry(v: unknown): v is NordCountry {
  return (
    typeof v === 'object' &&
    v !== null &&
    'id' in v &&
    'code' in v &&
    'name' in v &&
    typeof v.id === 'number' &&
    typeof v.code === 'string' &&
    typeof v.name === 'string'
  )
}

function isServer(v: unknown): v is NordServer {
  return (
    typeof v === 'object' &&
    v !== null &&
    'hostname' in v &&
    'station' in v &&
    'load' in v &&
    'status' in v &&
    'technologies' in v &&
    typeof v.hostname === 'string' &&
    typeof v.station === 'string' &&
    typeof v.load === 'number' &&
    typeof v.status === 'string' &&
    Array.isArray(v.technologies)
  )
}

function serversUrl(path: string, countryId: number, limit: number): string {
  const url = new URL(`${API}${path}`)
  url.searchParams.set('filters[country_id]', String(countryId))
  url.searchParams.set('filters[servers_technologies][identifier]', 'wireguard_udp')
  url.searchParams.set('limit', String(limit))
  return url.toString()
}

/** Resolve a country or a server hostname to endpoint and public key. */
export async function resolveNordTarget(
  target: NordTarget,
  fetchJson: JsonFetch = defaultJsonFetch,
): Promise<NordPreset> {
  const server = target.server?.trim() || undefined
  const country = target.country?.trim() || undefined
  if (server === undefined && country === undefined)
    throw new Error('give a country or a server hostname')

  const countries = asArray(await fetchJson(`${API}/servers/countries`), 'countries').filter(
    isCountry,
  )
  let countryId: number | undefined
  if (server !== undefined) {
    const code = countryCodeFromHostname(server)
    if (code === undefined)
      throw new Error(`"${server}" is not a server hostname (expected e.g. ch443.nordvpn.com)`)
    countryId = findCountryId(countries, code)
  } else if (country !== undefined) {
    countryId = findCountryId(countries, country)
    if (countryId === undefined) throw new Error(`unknown country "${country}"`)
  }
  if (countryId === undefined) throw new Error('unknown country for this server')

  const url =
    server !== undefined
      ? serversUrl('/servers', countryId, 5000)
      : serversUrl('/servers/recommendations', countryId, 10)
  const servers = asArray(await fetchJson(url), 'servers').filter(isServer)
  const picked = pickNordServer(servers, server)
  if (picked === undefined)
    throw new Error(`no online WireGuard server matches ${server ?? country ?? ''}`)
  return picked
}
