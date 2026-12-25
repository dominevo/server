import {
  addressWithoutSecrets,
  type MediaPlayerIdleReason,
  type MediaPlayerState,
  type MediaPlayerStatus,
} from '@dominevo/types'
import {
  DEFAULT_MEDIA_RECEIVER_APP_ID,
  type CastPlayerState,
  type CastReceiverSnapshot,
} from '../cast/messages.js'

const PLAYER_STATE: Record<CastPlayerState, MediaPlayerState> = {
  PLAYING: 'playing',
  PAUSED: 'paused',
  BUFFERING: 'buffering',
  IDLE: 'idle',
}

const IDLE_REASON: Readonly<Record<string, MediaPlayerIdleReason>> = {
  FINISHED: 'finished',
  CANCELLED: 'stopped',
  ERROR: 'error',
  INTERRUPTED: 'interrupted',
}

/**
 * The media-player slice for one receiver snapshot. A receiver running some other app is `on` and
 * says nothing of what plays; no app is `idle`. A time the receiver did not report stays `null`,
 * and `positionUpdatedAt` is when the receiver reported it, not when this snapshot was read.
 * While the media status of a just-adopted app is pending, what plays is not known: the previous
 * slice stands (only the volume follows), and without one the player is `on`.
 */
export function mapSnapshot(
  s: CastReceiverSnapshot,
  nowMs: number,
  previous: MediaPlayerStatus | null = null,
): MediaPlayerStatus {
  const volumeLevel =
    s.volume === null ? null : Math.max(0, Math.min(100, Math.round(s.volume * 100)))
  if (s.mediaPending && s.appId === DEFAULT_MEDIA_RECEIVER_APP_ID) {
    const base = previous !== null && previous.state !== 'off' ? previous : null
    return {
      ...(base ?? mapPending(nowMs)),
      volumeLevel,
      isMuted: s.muted,
      muteReadback: s.muted !== null,
      lastChangedAt: nowMs,
    }
  }
  const otherApp = s.appId !== null && s.appId !== DEFAULT_MEDIA_RECEIVER_APP_ID
  const noApp = s.appId === null
  const state: MediaPlayerState = otherApp
    ? 'on'
    : noApp || s.playerState === null
      ? 'idle'
      : PLAYER_STATE[s.playerState]
  return {
    state,
    stateSource: 'reported',
    assumedFields: [],
    volumeLevel,
    isMuted: s.muted,
    muteReadback: s.muted !== null,
    source: '',
    availableSources: [],
    sources: [],
    keys: [],
    currentMedia: null,
    position: s.currentTimeMs,
    duration: s.durationMs,
    shuffle: null,
    repeat: null,
    positionUpdatedAt: s.currentTimeMs === null ? null : s.positionReportedAtMs,
    // Everybody who sees the device reads the slice, and the address of a load can be a signed link.
    contentId:
      otherApp || noApp || s.contentId === null ? null : addressWithoutSecrets(s.contentId),
    idleReason:
      state === 'idle' && s.idleReason !== null ? (IDLE_REASON[s.idleReason] ?? null) : null,
    lastChangedAt: nowMs,
  }
}

/** The slice for an app that runs while nothing is known of what it plays. */
function mapPending(nowMs: number): MediaPlayerStatus {
  return {
    state: 'on',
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
    lastChangedAt: nowMs,
  }
}
