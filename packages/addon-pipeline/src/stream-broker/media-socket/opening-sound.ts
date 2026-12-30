import { errMsg, type IScopedLogger } from '@dominevo/types'
import type { CameraSoundSources } from '../camera-sound/camera-sounds.js'
import type { SoundListener, SoundListening } from '../camera-sound/sound-frame.js'
import type { LiveSound } from '../media-session/index.js'
import { SOUND_SOURCE_MAX_MS } from './limits.js'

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

/** What the first stream of a camera says of its sound, to whoever listens to it. */
type Verdict = 'has' | 'none' | 'unknown'

/**
 * The sound of a stream that has no pictures (D1335). Nothing else dials the source, so listening is
 * what starts it, also for a stream that is opened muted: only so is it known whether there is sound.
 *
 * @param letGoSources what was dialled for it is not used any more. Called once.
 */
export async function openSoundAlone(
  sounds: CameraSoundSources,
  { deviceId, camStreamIds, wanted }: SoundAsked,
  letGoSources: () => void,
  logger: IScopedLogger,
  signal: AbortSignal,
): Promise<OpeningSound> {
  const [served] = camStreamIds
  let tell: (verdict: Verdict) => void = () => {}
  const said = new Promise<Verdict>((resolve) => {
    tell = resolve
  })
  let ahead: SoundListening | null = sounds.listen(deviceId, served, {
    plainAac: true,
    onFrame: () => tell('has'),
    onSilence: (reason) => {
      if (reason === 'no-track' || reason === 'unsupported-codec') tell('none')
    },
  })
  let isReleased = false
  const letGo = (): void => {
    ahead?.close()
    ahead = null
  }
  const release = (): void => {
    if (isReleased) return
    isReleased = true
    letGo()
    letGoSources()
  }
  try {
    await Promise.race([ahead.ready, untilAborted(signal)])
    const found = await sounds.find(deviceId, camStreamIds, signal)
    const camStreamId = found ?? served
    const audio = found !== null || (await within(said, signal)) !== 'none'
    if (camStreamId !== served) {
      const other = sounds.listen(deviceId, camStreamId, HOLDS)
      letGo()
      ahead = other
    }
    // A muted stream holds no source: it is dialled again when it is turned on.
    if (!wanted || signal.aborted) letGo()
    return {
      audio,
      sound: {
        listen: (listener) => {
          const listening = sounds.listen(deviceId, camStreamId, listener)
          letGo()
          return listening
        },
        release,
      },
    }
  } catch (err) {
    logger.warn('media stream: the sound of the camera could not be asked for', {
      tags: { deviceId },
      meta: { error: errMsg(err) },
    })
    release()
    throw err
  }
}

function within(said: Promise<Verdict>, signal: AbortSignal): Promise<Verdict> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<Verdict>((resolve) => {
    timer = setTimeout(() => resolve('unknown'), SOUND_SOURCE_MAX_MS)
    timer.unref()
  })
  const gone = untilAborted(signal).then((): Verdict => 'unknown')
  return Promise.race([said, late, gone]).finally(() => clearTimeout(timer))
}

const untilAborted = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener('abort', () => resolve(), { once: true })
  })
