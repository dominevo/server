import type { SilenceReason } from '../camera-sound/sound-frame.js'
import type { OpenRefusal } from '../media-session/index.js'
import type { ClipAudioSilentReason } from '../recorded/clip-stream-feeder.js'

const REASONS: ReadonlyMap<string, OpenRefusal['reason']> = new Map([
  // A clip that is not there, and one of another camera, are the same answer.
  ['catalog-miss', 'not-found'],
  ['no-file-for-window', 'not-found'],
  ['provider-not-bound', 'not-found'],
  ['sleeping', 'battery-asleep'],
  ['wake-timeout', 'battery-unavailable'],
  ['wake-expired', 'battery-unavailable'],
])

/**
 * What the ways to a provider say when the named one does not serve this camera: they have no code for
 * it. Pinned to their sources by `clip-refusals.spec.ts`.
 */
export const NOT_BOUND_WORDS = [
  'is not bound to provider "',
  'no service answers provider "',
  "native-provider: no provider for '",
  '" not registered for device ',
] as const

/** The provider's word for a camera whose only playback somebody else has. */
export const REPLAY_BUSY = 'replay-busy'
/** For now: nothing is wrong with what was asked for. */
export const BUSY: OpenRefusal = { reason: 'busy', fallback: false }

/** The word for a refusal, where the call itself gave none. */
export const wordOf = ({ code, detail }: { readonly code: string; readonly detail: string }) =>
  code === 'fetch-failed' && NOT_BOUND_WORDS.some((words) => detail.includes(words))
    ? 'provider-not-bound'
    : code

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
