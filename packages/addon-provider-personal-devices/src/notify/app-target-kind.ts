import { BUCKET_TARGET_KIND, DOMINEVO_APP_TARGET_KIND, type TargetKind } from '@dominevo/types'
import { APP_KIND_ICON_MEDIA_TYPE, appKindIconUrl } from './app-kind-icon.js'

/** The one notification target kind this addon contributes: the Dominevo app on a registered phone. */
export const DOMINEVO_APP_KIND = DOMINEVO_APP_TARGET_KIND

const ID_PREFIX = `${DOMINEVO_APP_KIND}-`

/** The logo of a kind, served by this addon; `icon` stays the fallback name. */
export function logoOf(kind: string): { iconUrl: string; iconMediaType: string } {
  return { iconUrl: appKindIconUrl(kind), iconMediaType: APP_KIND_ICON_MEDIA_TYPE }
}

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
 * The kind descriptor. The media the notification center produced for the event, in its order
 * (still first, then the GIF, the clip, the event audio, the other cameras): up to `max` of them, counted by the
 * degrade engine WITHOUT the live entries. The push builder drops them from the tail when the
 * sealed payload is over budget, so the first still survives longest. `live-grant` is an
 * exchange link the extension posts for a watch-only page (planning#971); it takes no media slot.
 */
export function dominevoAppTargetKind(addonId: string): TargetKind {
  return {
    kind: DOMINEVO_APP_KIND,
    label: 'Dominevo app',
    icon: 'smartphone',
    ...logoOf(DOMINEVO_APP_KIND),
    addonId,
    configSchema: { sections: [] },
    supportsDiscovery: false,
    caps: APP_KIND_CAPS,
  }
}

/** The `dominevo-bucket` kind: the same push, so the same capabilities, to a group of people. */
export function dominevoBucketTargetKind(addonId: string): TargetKind {
  return {
    ...dominevoAppTargetKind(addonId),
    kind: BUCKET_TARGET_KIND,
    label: 'Notification bucket',
    icon: 'users',
    ...logoOf(BUCKET_TARGET_KIND),
  }
}

const APP_KIND_CAPS: TargetKind['caps'] = {
  attachments: {
    mediaTypes: ['image', 'gif', 'video', 'audio', 'live-grant', 'controls-grant'],
    mode: 'url',
    max: 8,
  },
  actions: 99, // unbounded: the push fallback (planning#1261) sheds actions only as a last resort
  actionIcons: false,
  // A group's push wears the group's name, icon and colour as its sender (planning#1259).
  senderFace: true,
  levels: [],
  format: ['text'],
  clickUrl: true,
  sound: false,
  ttl: false,
  bodyMaxLen: 1000,
}
