/** What a player plays: only what the device reports says it, not its tile. */
import {
  deriveMediaPlayerView,
  type DeviceTile,
  type MediaPlayerStatus,
  MediaPlayerStatusSchema,
} from '@dominevo/types'
import { useTrpcClient } from '@dominevo/ui-library'
import { useDeviceStatus } from '../../data/use-device-status'
import type { WidgetRead } from '../../data/widget-read'
import { drawnDevice } from '../../detail/use-device-detail'

export interface Playing {
  readonly on: boolean
  readonly read: WidgetRead<MediaPlayerStatus | null>
  readonly status: MediaPlayerStatus | null
  readonly playing: ReturnType<typeof deriveMediaPlayerView>['nowPlaying'] | null
}

export function usePlaying(tile: DeviceTile): Playing {
  const client = useTrpcClient()
  const on = tile.state !== 'off' && tile.state !== 'offline' && tile.state !== 'unknown'
  const read = useDeviceStatus({
    cap: 'media-player',
    deviceId: drawnDevice(tile, tile.authority),
    read: (input) => client.mediaPlayer.getStatus.query(input),
    schema: MediaPlayerStatusSchema,
    enabled: on,
  })
  // What a player that is off played before is not what it plays.
  const status = on && read.status === 'ok' ? read.data : null
  return {
    on,
    read,
    status,
    playing: status ? deriveMediaPlayerView(status, []).nowPlaying : null,
  }
}
