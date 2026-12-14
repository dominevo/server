import { NET_HOST_SYSTEMS, type NetHost } from '@dominevo/types'
import type { NetToolsT } from './refusals'

export type NetHostSystem = NetHost['system']

/** The system's name in the operator's language. */
export function systemLabel(t: NetToolsT, system: NetHostSystem): string {
  switch (system) {
    case 'linux':
      return t('system.linux')
    case 'nas':
      return t('system.nas')
    case 'windows':
      return t('system.windows')
    case 'mac':
      return t('system.mac')
    case 'network':
      return t('system.network')
    case 'web':
      return t('system.web')
    case 'printer':
      return t('system.printer')
    case 'other':
      return t('system.other')
  }
}

export function parseSystem(value: string): NetHostSystem {
  return NET_HOST_SYSTEMS.find((system) => system === value) ?? 'other'
}

/** "ssh · sftp ×2" — what a host is set up to offer, in one line. */
export function offersLine(host: NetHost): string {
  const counts = new Map<string, number>()
  for (const share of host.shares) counts.set(share.protocol, (counts.get(share.protocol) ?? 0) + 1)
  const shares = [...counts.entries()].map(([kind, n]) => (n > 1 ? `${kind} ×${String(n)}` : kind))
  return [...(host.terminal.ssh ? ['ssh'] : []), ...shares].join(' · ')
}
