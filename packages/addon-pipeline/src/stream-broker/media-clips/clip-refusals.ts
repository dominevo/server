import type { SilenceReason } from '../camera-sound/sound-frame.js'
import type { OpenRefusal } from '../media-session/index.js'
import type { ClipAudioSilentReason } from '../recorded/clip-stream-feeder.js'

const REASONS: ReadonlyMap<string, OpenRefusal['reason']> = new Map([
  // A clip that is not there, and one of another camera, are the same answer.
  ['catalog-miss', 'not-found'],
  ['no-file-for-window', 'not-found'],
  ['sleeping', 'battery-asleep'],
  ['wake-timeout', 'battery-unavailable'],
  ['wake-expired', 'battery-unavailable'],
])

/** What the page is told for the provider's own word. Nothing else plays it, so there is no fallback. */
export const refusalOf = (code: string): OpenRefusal => ({
  reason: REASONS.get(code) ?? 'source-unavailable',
  fallback: false,
})

const SILENCES: ReadonlyMap<ClipAudioSilentReason, SilenceReason> = new Map([
  ['no-audio-track', 'no-track'],
  ['unsupported-codec', 'unsupported-codec'],
  ['codec-mismatch', 'unsupported-codec'],
])

/** Why a clip gives no sound, in the words of the wire. */
export const silenceOf = (reason: ClipAudioSilentReason | null): SilenceReason =>
  (reason === null ? undefined : SILENCES.get(reason)) ?? 'failed'
