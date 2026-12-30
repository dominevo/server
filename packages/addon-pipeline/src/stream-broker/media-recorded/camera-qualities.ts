import type { CamProfile, IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import type { MediaLiveSources } from '../media-socket/live-sources.js'

export interface CameraQualitiesDeps {
  /** Only the list of qualities: it opens nothing. */
  readonly sources: Pick<MediaLiveSources, 'slots'>
  readonly logger: IScopedLogger
  readonly connectionId: string
}

/** The qualities of a camera, for a stream that starts in stored pictures. Never dials or wakes it. */
export async function cameraQualities(
  { sources, logger, connectionId }: CameraQualitiesDeps,
  deviceId: number,
): Promise<readonly CamProfile[]> {
  try {
    const slots = await sources.slots(deviceId)
    return slots
      .filter(({ sourceCamStreamId }) => sourceCamStreamId !== null)
      .map(({ profile }) => profile)
  } catch (err) {
    logger.warn('media stream: the qualities of the camera are not known', {
      tags: { deviceId },
      meta: { connectionId, error: errMsg(err) },
    })
    return []
  }
}
