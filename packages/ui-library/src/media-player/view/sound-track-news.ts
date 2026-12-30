/** What a view says of the sound it lends as a track. */

/** Why there would be nothing in a track, as far as it is known now. Another stream may be another matter. */
export type SoundTrackObstacle =
  /** The browser cannot make a track of sound. */
  | 'browser'
  /** The view is closed. */
  | 'view-closed'
  /** Nothing is shown, or there is no connection. */
  | 'no-picture'
  /** The hub is an older one, and sends no sound. */
  | 'not-served'
  /** The camera, or what is played of it, has no sound. */
  | 'no-track'
  /** Its sound cannot be decoded here, or cannot be read, or the hub cannot convert it. */
  | 'codec'
  /** The person may not hear this camera. The hub says so only when it is asked. */
  | 'no-right'

/** `not-known`: the hub has not said it yet. `possible`: as far as anybody can say before it is tried. */
export type SoundTrackOutlook = 'possible' | 'not-known' | SoundTrackObstacle

/** Why the track is silent now. It may sound again by itself, and is the same track then. */
export type SoundTrackSilence =
  | Exclude<SoundTrackObstacle, 'browser' | 'view-closed'>
  /** It is on its way. */
  | 'waiting'
  /** The picture stands. */
  | 'standing'
  /** It plays at another speed than that of life. */
  | 'rate'
  /** It comes more than a second after its picture. */
  | 'late'
  /** The hub, or the decoder, gave up for now. */
  | 'failed'

export type SoundTrackNews =
  | { readonly kind: 'sounding' }
  | { readonly kind: 'silent'; readonly reason: SoundTrackSilence }
  /**
   * The browser wants a touch in the page, before the first sound or in the middle of it. The next one is
   * used, and the track is silent until then.
   */
  | { readonly kind: 'blocked' }
  /** The last word. The track is over, and nobody gave it back. */
  | { readonly kind: 'ended'; readonly reason: 'view-closed' | 'browser' }

export interface LentSound {
  readonly ok: true
  /** The same until it is given back: neither a reconnect nor another picture ends or replaces it. */
  readonly track: MediaStreamTrack
  /** Ends the track. The hub is not asked for sound any more, unless somebody listens. */
  giveBack(): void
}

export interface SoundNotLent {
  readonly ok: false
  readonly reason: 'browser' | 'view-closed'
}

export type OnSoundTrack = (news: SoundTrackNews) => void
