/**
 * Turn one multicast datagram into what the proposal stream understands.
 * Pure: a malformed or irrelevant packet yields nothing.
 */
import type { DiscoveryObservation } from '@dominevo/types'
import { mdnsServicesOf, parseMdnsRecords } from '../scan/dns-wire.js'

const MAX_HEADERS = 32
const SSDP_PORT = 1900

export interface MdnsPacketContent {
  readonly sightings: readonly DiscoveryObservation[]
  /** Every A record of the packet, by lower-cased host name: it may belong to another packet's service. */
  readonly addresses: ReadonlyMap<string, string>
}

export function parseMdnsPacket(data: Buffer): MdnsPacketContent {
  const records = parseMdnsRecords(data)
  const sightings = mdnsServicesOf(records)
    .filter((service) => service.port > 0)
    .map(
      (service): DiscoveryObservation => ({
        kind: 'mdns',
        serviceType: service.serviceType,
        instance: service.instance,
        host: service.host,
        address: service.address,
        port: service.port,
        txt: service.txt,
      }),
    )
  return { sightings, addresses: records.addresses }
}

/** A NOTIFY (`NT`) or a search response (`ST`); an M-SEARCH request is somebody asking. */
export function parseSsdpPacket(data: Buffer, from: string): DiscoveryObservation | null {
  const lines = data.toString('utf8').split(/\r?\n/)
  const first = lines[0] ?? ''
  const isNotify = /^NOTIFY\s/i.test(first)
  if (!isNotify && !/^HTTP\/1\.[01]\s+200/.test(first)) return null
  const headers: Record<string, string> = {}
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    if (Object.keys(headers).length >= MAX_HEADERS) break
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim()
  }
  if (isNotify && headers['nts'] !== 'ssdp:alive') return null
  const target = isNotify ? headers['nt'] : headers['st']
  if (target === undefined || target.length === 0) return null
  return { kind: 'ssdp', host: from, port: SSDP_PORT, target, headers }
}

/**
 * What identifies a sighting for de-duplication: who said it and about what. For SSDP that is also
 * WHICH device (`USN`) and where its description is (`LOCATION`): one host can carry two devices of a
 * kind, and one that comes back on another port is news.
 */
export function observationKey(o: DiscoveryObservation): string {
  return o.kind === 'mdns'
    ? `mdns|${o.address ?? o.host}|${o.serviceType}|${o.instance}`
    : `ssdp|${o.host}|${o.target}|${o.headers['usn'] ?? ''}|${o.headers['location'] ?? ''}`
}
