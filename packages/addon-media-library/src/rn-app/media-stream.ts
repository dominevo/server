/**
 * media-stream — the pure part of a film played as the hub's stream: whether this player can be
 * given one, the hub's answers read at the boundary, the file's sound tracks (a stream carries one
 * of them), its subtitle renditions as the player lists them, what to do about a stream that is no longer converting, and the words for a refusal.
 */
import { storedTrack } from './media-start-tracks.js'
import type {
  MediaConversionSlots,
  MediaStreamPlayer,
  MediaStreamRefusal,
  MediaStreamState,
} from '@dominevo/types'
import type { Translate } from './i18n/translate.js'
import type { MediaItemDetail } from './media-model.js'
import type { PlayerTrack } from './media-tracks.js'

const HLS_TYPE = 'application/vnd.apple.mpegurl'
/** The hub's lease is never renewed faster than this, whatever it says. */
export const MIN_RENEW_MS = 10

/**
 * The player named to the hub, or `null` where a segmented stream cannot be played: a browser
 * plays one only when its own `<video>` does.
 */
export function streamPlayerOf(platform: string): MediaStreamPlayer | null {
  if (platform === 'ios' || platform === 'android') return platform
  if (platform !== 'web' || typeof document === 'undefined') return null
  return document.createElement('video').canPlayType(HLS_TYPE) === '' ? null : 'web'
}

/** One subtitle rendition of a stream, as the hub names it. */
export interface StreamSubtitle {
  /** What the player reports as the track's title. */
  readonly name: string
  /** The external subtitle of the item it is; `null` for a track inside the film. */
  readonly fileId: string | null
  readonly forced: boolean
  /** The track's own title in the film; absent from a hub that does not say it. */
  readonly title?: string | undefined
}

export interface SubtitleWords {
  readonly forced: string
  readonly file: string
}

/**
 * The renditions the player reports, as tracks of the sheet. The player's title is the hub's name
 * for the rendition: in its place go only what a language does not say.
 */
export function streamTextTracks(
  reported: readonly PlayerTrack[],
  renditions: readonly StreamSubtitle[],
  words: SubtitleWords,
): readonly PlayerTrack[] {
  return reported.map((track) => {
    const rendition = renditions.find(({ name }) => name === track.title)
    if (rendition === undefined) return track
    const marks = [
      rendition.forced ? words.forced : null,
      rendition.fileId === null ? null : words.file,
    ].filter((mark) => mark !== null)
    return { ...track, title: rendition.title, marks, forced: rendition.forced }
  })
}

/** The number the player gives the rendition of a subtitle file, or `null`. */
export function trackOfFile(
  reported: readonly PlayerTrack[],
  renditions: readonly StreamSubtitle[],
  fileId: string,
): number | null {
  const name = renditions.find((rendition) => rendition.fileId === fileId)?.name
  return reported.find((track) => track.title === name)?.index ?? null
}

/** The file whose rendition the player numbers `index`, or `null`. */
export function fileOfTrack(
  reported: readonly PlayerTrack[],
  renditions: readonly StreamSubtitle[],
  index: number,
): string | null {
  const title = reported.find((track) => track.index === index)?.title
  return renditions.find((rendition) => rendition.name === title)?.fileId ?? null
}

/** Why the film is not delivered: the hub's refusal, or a running stream stopped for detection. */
export interface StreamWhy {
  readonly reason: MediaStreamRefusal | 'stopped-for-detection'
  readonly slots: MediaConversionSlots | null
}

export type StreamAnswer =
  | { readonly delivery: 'original' }
  | {
      readonly delivery: 'stream'
      readonly streamId: string
      readonly url: string
      readonly renewEveryMs: number
      readonly audioStream: number | null
      readonly subtitles: readonly StreamSubtitle[]
    }
  | { readonly delivery: 'refused'; readonly why: StreamWhy | null }

const REFUSAL_KEYS: Readonly<Record<StreamWhy['reason'], string>> = {
  'picture-conversion-needed': 'media.stream.pictureNeeded',
  'not-probed': 'media.stream.notProbed',
  'no-keyframe-index': 'media.stream.noKeyframes',
  'file-unreadable': 'media.stream.fileUnreadable',
  'unknown-audio-track': 'media.stream.unknownSound',
  'converter-unavailable': 'media.stream.converterUnavailable',
  'conversion-off': 'media.stream.conversionOff',
  'converter-busy': 'media.stream.busy',
  'encoder-busy': 'media.stream.encoderBusy',
  'detection-busy': 'media.stream.detectionBusy',
  'disk-full': 'media.stream.diskFull',
  'disk-unknown': 'media.stream.diskUnknown',
  'file-changed': 'media.stream.fileChanged',
  'not-found': 'media.stream.notAllowed',
  'access-unreadable': 'media.stream.accessUnreadable',
  'stopped-for-detection': 'media.stream.stoppedForDetection',
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
const isReason = (value: unknown): value is StreamWhy['reason'] =>
  typeof value === 'string' && Object.hasOwn(REFUSAL_KEYS, value)
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

function parseSlots(raw: unknown): MediaConversionSlots | null {
  if (!isRecord(raw)) return null
  const { of, used, limit, own, ownLimit } = raw
  if (of === 'everybody' && isCount(used) && isCount(limit)) return { of, used, limit }
  if (of === 'person' && isCount(own) && isCount(ownLimit)) return { of, own, ownLimit }
  return null
}

function parseSubtitles(raw: unknown): readonly StreamSubtitle[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry: unknown) => {
    if (!isRecord(entry)) return []
    const { name, fileId, forced, title } = entry
    if (typeof name !== 'string' || typeof forced !== 'boolean') return []
    return [
      {
        name,
        forced,
        fileId: typeof fileId === 'string' ? fileId : null,
        ...(typeof title === 'string' ? { title } : {}),
      },
    ]
  })
}

/** The answer of `openStream`; `null` when the hub gave none that can be read. */
export function parseStreamAnswer(raw: unknown): StreamAnswer | null {
  if (!isRecord(raw)) return null
  if (raw.delivery === 'original') return { delivery: 'original' }
  if (raw.delivery === 'refused') {
    const why = isReason(raw.reason) ? { reason: raw.reason, slots: parseSlots(raw.slots) } : null
    return { delivery: 'refused', why }
  }
  const { streamId, url, renewEveryMs, audioStream } = raw
  if (raw.delivery !== 'stream' || typeof streamId !== 'string' || typeof url !== 'string')
    return null
  if (!isCount(renewEveryMs)) return null
  return {
    delivery: 'stream',
    streamId,
    url,
    renewEveryMs: Math.max(MIN_RENEW_MS, renewEveryMs),
    audioStream: isCount(audioStream) ? audioStream : null,
    subtitles: parseSubtitles(raw.subtitles),
  }
}

/** The answer of `renewStream`; `null` when it cannot be read. */
export function parseStreamState(raw: unknown): MediaStreamState | null {
  if (!isRecord(raw)) return null
  const { state, endReason, waitingFor } = raw
  if (state !== 'running' && state !== 'sleeping' && state !== 'ended') return null
  return {
    state,
    endReason: endReason === null || !isEndReason(endReason) ? null : endReason,
    waitingFor:
      waitingFor === 'converter-busy' ||
      waitingFor === 'encoder-busy' ||
      waitingFor === 'detection-busy'
        ? waitingFor
        : null,
  }
}

type EndReason = NonNullable<MediaStreamState['endReason']>
const END_REASONS: Readonly<Record<EndReason, 'reopen' | 'stopped' | 'give-up'>> = {
  closed: 'reopen',
  'lease-expired': 'reopen',
  'title-hidden': 'reopen',
  'file-changed': 'reopen',
  'max-age': 'reopen',
  shutdown: 'reopen',
  'detection-busy': 'stopped',
  replaced: 'give-up',
  'disk-full': 'give-up',
  'format-changed': 'give-up',
  'converter-failed': 'give-up',
  'too-slow': 'give-up',
}
const isEndReason = (value: unknown): value is EndReason =>
  typeof value === 'string' && Object.hasOwn(END_REASONS, value)

/**
 * What a renewal asks for. A sleeping stream, and one that ended without saying anything against
 * it, is opened again; one stopped to protect detection is told; one that failed is a failure.
 */
export function afterRenew(state: MediaStreamState): 'keep' | 'reopen' | 'stopped' | 'give-up' {
  if (state.state === 'running') return 'keep'
  if (state.state === 'sleeping') return 'reopen'
  return state.endReason === null ? 'reopen' : END_REASONS[state.endReason]
}

export interface FileSound {
  /** The file's sound tracks as the player's sheet lists them, numbered in file order. */
  readonly tracks: readonly PlayerTrack[]
  /** The index in the file of the track numbered `n`, or `null`. */
  readonly fileIndexOf: (n: number) => number | null
  /** The index in the file of the track played when none is asked for. */
  readonly first: number | null
}

export function fileSoundOf(file: MediaItemDetail['file'] | undefined): FileSound {
  const sounds = (file?.streams ?? []).filter((s) => s.kind === 'audio')
  const first = sounds.find((s) => s.isDefault) ?? sounds[0]
  return {
    tracks: sounds.map((sound, index) => ({
      ...storedTrack(sound, index),
      selected: sound === first,
    })),
    fileIndexOf: (n) => sounds[n]?.index ?? null,
    first: first?.index ?? null,
  }
}

/** The sentence for a refusal. */
export function streamRefusalText(t: Translate, why: StreamWhy, device: string): string {
  const { reason, slots } = why
  if (reason === 'converter-busy' && slots !== null)
    return slots.of === 'everybody'
      ? t('media.stream.busyEverybody', { used: slots.used })
      : t('media.stream.busyPerson', { own: slots.own })
  return t(REFUSAL_KEYS[reason], { device })
}
