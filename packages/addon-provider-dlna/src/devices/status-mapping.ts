import {
  addressWithoutSecrets,
  MEDIA_PLAYER_NOT_READ_AT,
  type MediaPlayerIdleReason,
  type MediaPlayerState,
  type MediaPlayerStatus,
} from '@dominevo/types'
import type {
  PositionInfo,
  TransportInfo,
  TransportState,
  VolumeInfo,
} from '../upnp/renderer-client.js'

/** The clock behind a last reading is trusted this far, so a silence is not taken for playing on. */
const MAX_PLAYED_ON_MS = 10_000
/** A film that stops this close to its end ended by itself. */
const END_MARGIN_MS = 5_000

/** Longer than any address of a film. What a renderer names is its own text, and it is published. */
const MAX_ADDRESS_LENGTH = 2_048

const STATE: Readonly<Record<TransportState, MediaPlayerState>> = {
  playing: 'playing',
  paused: 'paused',
  transitioning: 'buffering',
  idle: 'idle',
  other: 'on',
}

export const OFF_STATUS: MediaPlayerStatus = {
  state: 'off',
  stateSource: 'reported',
  assumedFields: [],
  volumeLevel: null,
  isMuted: null,
  muteReadback: false,
  source: '',
  availableSources: [],
  sources: [],
  keys: [],
  currentMedia: null,
  position: null,
  duration: null,
  shuffle: null,
  repeat: null,
  positionUpdatedAt: null,
  contentId: null,
  idleReason: null,
  lastChangedAt: MEDIA_PLAYER_NOT_READ_AT,
}

/** One reading of the renderer. `position` is read only while something plays or loads. */
export interface Reading {
  readonly transport: TransportInfo
  readonly position: PositionInfo | null
  readonly volume: VolumeInfo
}

/** The address to publish, without its signature; `null` for anything that is not a web address. */
function publishable(uri: string | null): string | null {
  if (uri === null || uri.length > MAX_ADDRESS_LENGTH || !URL.canParse(uri)) return null
  const { protocol } = new URL(uri)
  return protocol === 'http:' || protocol === 'https:' ? addressWithoutSecrets(uri) : null
}

export function isActive(state: TransportState): boolean {
  return state === 'playing' || state === 'paused' || state === 'transitioning'
}

function withVolume(volume: VolumeInfo): MediaPlayerStatus {
  return {
    ...OFF_STATUS,
    volumeLevel: volume.level,
    isMuted: volume.muted,
    muteReadback: volume.muted !== null,
  }
}

/**
 * A film the hub just handed over, until it plays from where it was asked to. The renderer's own
 * reports of that moment (stopped, position zero) describe the change-over and not the film, so
 * nobody is told a position; the address is told once the renderer has shown it.
 */
export function startingStatus(
  shownAddress: string | null,
  volume: VolumeInfo,
  nowMs: number,
): MediaPlayerStatus {
  return {
    ...withVolume(volume),
    state: 'buffering',
    contentId: shownAddress === null ? null : addressWithoutSecrets(shownAddress),
    lastChangedAt: nowMs,
  }
}

/** The renderer says it stopped, never why: how far it had come and who asked tell the reasons apart. */
function whyIdle(
  previous: MediaPlayerStatus,
  failed: boolean,
  stoppedByHub: boolean,
  nowMs: number,
): MediaPlayerIdleReason | null {
  if (previous.state === 'idle') return previous.idleReason
  if (previous.state === 'off' || previous.state === 'on') return null
  const { position, duration, positionUpdatedAt } = previous
  if (!stoppedByHub && position !== null && duration !== null) {
    const playedOn =
      previous.state === 'playing' && positionUpdatedAt !== null
        ? Math.min(nowMs - positionUpdatedAt, MAX_PLAYED_ON_MS)
        : 0
    if (position + playedOn >= duration - Math.min(END_MARGIN_MS, duration / 10)) return 'finished'
  }
  return failed ? 'error' : 'stopped'
}

/**
 * The media-player slice for one reading. An idle renderer names no film and no position: it still
 * remembers the last address and says zero, and neither is something that plays.
 */
export function mapReading(
  reading: Reading,
  previous: MediaPlayerStatus,
  stoppedByHub: boolean,
  nowMs: number,
): MediaPlayerStatus {
  const base = { ...withVolume(reading.volume), lastChangedAt: nowMs }
  const { transport, position } = reading
  if (!isActive(transport.state) || position === null)
    return {
      ...base,
      state: STATE[transport.state],
      idleReason:
        transport.state === 'idle'
          ? whyIdle(previous, transport.failed, stoppedByHub, nowMs)
          : null,
    }
  // Everybody who sees the device reads the slice, and the address of a load can be a signed link.
  const contentId = publishable(position.uri)
  // While it buffers a renderer may say zero: the film did not go back to its beginning.
  const reset =
    transport.state === 'transitioning' &&
    (position.positionMs ?? 0) === 0 &&
    contentId === previous.contentId &&
    previous.position !== null
  return {
    ...base,
    // Something nobody can name plays: the renderer is taken, like one that runs an app of its own.
    state: contentId === null ? 'on' : STATE[transport.state],
    contentId,
    position: reset ? previous.position : position.positionMs,
    positionUpdatedAt: reset
      ? previous.positionUpdatedAt
      : position.positionMs === null
        ? null
        : nowMs,
    duration: position.durationMs,
  }
}

/** Equal but for the time it was written: such a slice is not worth telling anybody. */
export function sameStatus(a: MediaPlayerStatus, b: MediaPlayerStatus): boolean {
  const { lastChangedAt: _a, ...restA } = a
  const { lastChangedAt: _b, ...restB } = b
  return JSON.stringify(restA) === JSON.stringify(restB)
}
