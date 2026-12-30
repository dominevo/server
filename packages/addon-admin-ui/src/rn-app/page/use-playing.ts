/** What a player plays, as its device reports it: no tile says it. */
import {
  type DeviceTile,
  deriveMediaPlayerView,
  MediaPlayerStatusSchema,
  type NowPlayingView,
} from '@dominevo/types'
import { useCapClient } from '@dominevo/viewer-kit'
import { useHostSeen, useHubConnected } from '../../dashboards/data/host'
import { useDeviceStatus } from '../../dashboards/data/use-device-status'
import { drawnDevice } from '../../dashboards/model/containers'

/** `tile` absent = not a player that is on: nothing is asked. */
export function usePlaying(tile: DeviceTile | undefined): NowPlayingView | null {
  const client = useCapClient()
  const seen = useHostSeen()
  const connected = useHubConnected()
  const read = useDeviceStatus({
    cap: 'media-player',
    deviceId: tile ? drawnDevice(tile, tile.authority) : 0,
    read: (input) => client.query('mediaPlayer', 'getStatus', input),
    schema: MediaPlayerStatusSchema,
    enabled: tile !== undefined && seen && connected,
  })
  if (!tile || read.status !== 'ok' || read.data === null) return null
  return deriveMediaPlayerView(read.data, []).nowPlaying
}
