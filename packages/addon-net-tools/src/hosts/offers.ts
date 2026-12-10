import type { NetOffer, NetPortProbeResult } from '@dominevo/types'

/**
 * What "Check what it offers" looks for. An open port is a HINT that pre-ticks
 * a row in the new-host form, not proof of the service behind it.
 */
export const OFFER_PORTS = [
  { service: 'ssh', port: 22 },
  { service: 'sftp', port: 22 },
  { service: 'smb', port: 445 },
  { service: 'nfs', port: 2049 },
  { service: 'webdav', port: 443 },
  { service: 'ftp', port: 21 },
] as const satisfies readonly { service: NetOffer['service']; port: number }[]

/** The distinct ports to probe, in declaration order. */
export function offerPorts(): readonly number[] {
  return [...new Set(OFFER_PORTS.map((o) => o.port))]
}

/** One offer per service; a port the probe did not answer for reads as closed. */
export function offersFromProbe(results: readonly NetPortProbeResult[]): readonly NetOffer[] {
  return OFFER_PORTS.map(({ service, port }) => ({
    service,
    probe: results.find((r) => r.port === port) ?? {
      port,
      open: false,
      latencyMs: null,
    },
  }))
}
