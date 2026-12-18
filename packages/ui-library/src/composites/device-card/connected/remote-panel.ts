/**
 * The layout the device card's remote view draws: what `remote.getLayout`
 * answers (the linked template, else the one derived from the resolved roles),
 * the roles that resolve and the declared sources (`media-player-commands`).
 */
import type {
  MediaCommandsDescription,
  MediaPlayerStatus,
  RemoteLayoutPayload,
} from '@dominevo/types'
import type { CardRemotePanel } from '../shell/model'

/** The roles that do something on the device, as the card lists them. */
export function resolvedRoles(
  described: MediaCommandsDescription | null | undefined,
): readonly { readonly role: string; readonly label: string }[] {
  if (described == null) return []
  return described.roles.filter((entry) => entry.resolution !== 'absent')
}

export function remotePanelOf(
  deviceId: number,
  described: MediaCommandsDescription | null | undefined,
  layout: RemoteLayoutPayload | null | undefined,
  assumed: Pick<MediaPlayerStatus, 'source'> | null | undefined,
): CardRemotePanel | null {
  const roles = resolvedRoles(described)
  if (described == null || roles.length === 0) return null
  if (layout == null || layout.buttons.length === 0) return null
  return {
    layout,
    boundRoles: roles.map((entry) => entry.role),
    sources: described.sources,
    currentSource: assumed?.source ?? '',
    deviceId,
  }
}
