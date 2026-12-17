import type { MediaPlayerState, MediaPlayerStatus } from '@dominevo/types'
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

/**
 * The media-player slice for one receiver snapshot. A receiver running some other app is `on` and
 * says nothing of what plays; no app is `idle`. A time the receiver did not report stays `null`.
 */
export function mapSnapshot(s: CastReceiverSnapshot, nowMs: number): MediaPlayerStatus {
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
    volumeLevel: s.volume === null ? null : Math.max(0, Math.min(100, Math.round(s.volume * 100))),
    isMuted: s.muted,
    muteReadback: s.muted !== null,
    source: '',
    availableSources: [],
    currentMedia: null,
    position: s.currentTimeMs,
    duration: s.durationMs,
    shuffle: null,
    repeat: null,
    positionUpdatedAt: nowMs,
    contentId: otherApp || noApp ? null : s.contentId,
    lastChangedAt: nowMs,
  }
}
