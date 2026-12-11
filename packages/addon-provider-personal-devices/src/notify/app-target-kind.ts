import type { TargetKind } from '@dominevo/types'

/** The one notification target kind this addon contributes: the Dominevo app on a registered phone. */
export const DOMINEVO_APP_KIND = 'dominevo-app'

const ID_PREFIX = `${DOMINEVO_APP_KIND}-`

/** The target id of a phone: derived from its device id, never stored. */
export function appTargetId(deviceId: number): string {
  return `${ID_PREFIX}${deviceId}`
}

/** The device id a target id names, or null when it is not one of ours. */
export function deviceIdOfAppTarget(targetId: string): number | null {
  if (!targetId.startsWith(ID_PREFIX)) return null
  const digits = targetId.slice(ID_PREFIX.length)
  if (!/^[0-9]+$/.test(digits)) return null
  const deviceId = Number(digits)
  return Number.isSafeInteger(deviceId) ? deviceId : null
}

/**
 * The kind descriptor. Slice A carries the image only, and no `live` entry: the phone's
 * extension downloads the FIRST media entry and shows it; anything else would only spend the
 * push budget. `max: 1` keeps it to that one.
 */
export function dominevoAppTargetKind(addonId: string): TargetKind {
  return {
    kind: DOMINEVO_APP_KIND,
    label: 'Dominevo app',
    icon: 'smartphone',
    addonId,
    configSchema: { sections: [] },
    supportsDiscovery: false,
    caps: {
      attachments: { mediaTypes: ['image'], mode: 'url', max: 1 },
      actions: 3,
      actionIcons: false,
      levels: [],
      format: ['text'],
      clickUrl: true,
      sound: false,
      ttl: false,
      bodyMaxLen: 1000,
    },
  }
}
