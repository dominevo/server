import { errMsg, type IScopedLogger } from '@dominevo/types'
import type { CameraSoundSources } from '../camera-sound/camera-sounds.js'
import type { SoundListener, SoundListening } from '../camera-sound/sound-frame.js'
import type { LiveSound } from '../media-session/index.js'

export interface SoundAsked {
  readonly deviceId: number
  /** The streams of the camera, the one whose picture is served first. */
  readonly camStreamIds: readonly [string, ...string[]]
  /** The stream is opened with sound. */
  readonly wanted: boolean
}

export interface OpeningSound {
  /** The camera has sound to ask for. */
  readonly audio: boolean
  readonly sound: LiveSound
}

/** Keeps the source open until the stream itself listens. */
const HOLDS: SoundListener = { onFrame: () => {}, onSilence: () => {} }

/**
 * The sound of a stream that is being opened. Of a stream that is opened muted, nothing is started: it
 * is only asked whether there is any. Else the source, or our encoder, begins before the first picture
 * is there. Sound stays with the stream of the camera it began with, whatever quality is shown.
 */
export async function openSound(
  sounds: CameraSoundSources,
  { deviceId, camStreamIds, wanted }: SoundAsked,
  logger: IScopedLogger,
  signal: AbortSignal,
): Promise<OpeningSound> {
  const [served] = camStreamIds
  const found = await sounds.find(deviceId, camStreamIds, signal).catch((err: unknown) => {
    logger.warn('media stream: it is not known whether the camera has sound', {
      tags: { deviceId },
      meta: { error: errMsg(err) },
    })
    return null
  })
  const camStreamId = found ?? served
  let ahead: SoundListening | null = null
  const letGo = (): void => {
    ahead?.close()
    ahead = null
  }
  if (found !== null && wanted && !signal.aborted) {
    const listening = sounds.listen(deviceId, camStreamId, HOLDS)
    ahead = listening
    await Promise.race([listening.ready, untilAborted(signal)])
  }
  return {
    audio: found !== null,
    sound: {
      listen: (listener) => {
        const listening = sounds.listen(deviceId, camStreamId, listener)
        letGo()
        return listening
      },
      release: letGo,
    },
  }
}

const untilAborted = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener('abort', () => resolve(), { once: true })
  })
