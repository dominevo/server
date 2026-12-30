import type { ClipPlaybackOptions } from '@dominevo/types'
import type {
  ClipDialArgs,
  ClipDialCapInput,
  ClipReadArgs,
  ClipReadCapInput,
} from './clip-cap-input.js'
import { clipDialCapInput, clipReadCapInput } from './clip-cap-input.js'
import { dialAnswerFromError } from './clip-stream-dial-answer.js'
import type { ClipStreamDialAnswer } from './clip-stream-feeder.js'

/** The methods of `videoclips`, as the addon calls them. */
export interface ClipCapCalls {
  readBytes(input: ClipReadCapInput): Promise<{ readonly base64: string }>
  dial(
    input: ClipDialCapInput,
  ): Promise<Omit<Extract<ClipStreamDialAnswer, { kind: 'dialed' }>, 'kind'>>
  options(input: ClipOptionsCapInput): Promise<Pick<ClipPlaybackOptions, 'rates'>>
}

export type ClipOptionsCapInput = { readonly deviceId: number; readonly provider: string }

/** How the clips a provider keeps are reached, for every host that plays them. */
export interface ClipAccess {
  /** Reads one clip file whole, by handle (D575). */
  readonly readBytes: (args: ClipReadArgs) => Promise<Uint8Array>
  /** Asks for the clip's stream (D597). Never throws. */
  readonly dial: (args: ClipDialArgs) => Promise<ClipStreamDialAnswer>
  /** The speeds the clips of this provider play at (D612). `null`: it does not say. Never throws. */
  readonly rates: (args: ClipOptionsCapInput) => Promise<readonly number[] | null>
}

/**
 * `provider` is NAMED in every call. This broker lives in the same addon as the RECORDER's videoclips
 * provider, and with no provider named the in-process resolution hands the call to that sibling,
 * which has no file behind an analytics visit. The name is the whole pin: the hub's mount
 * (`pinnedProvider`) and the transport (`narrowToPinnedProvider`, D593) both honour it, and a second
 * field here would be read by neither.
 *
 * `wake` rides along only when a person's own act set it; `clip-cap-input.ts` is the one composition.
 */
export function createClipAccess(calls: ClipCapCalls): ClipAccess {
  return {
    // One bounded fetch of a whole compressed file; every frame is decoded in this process (D9/D18).
    // The method is optional: a provider without it throws, and the clip source names the refusal.
    readBytes: async (args) => {
      const { base64 } = await calls.readBytes(clipReadCapInput(args))
      return new Uint8Array(Buffer.from(base64, 'base64'))
    },
    // One call for a one-shot URL on the provider's own loopback listener, which the broker then dials
    // directly. A thrown error is CLASSIFIED: a provider that predates the method is `unavailable`, a
    // refusal of the clip vocabulary keeps its code. The audio codec is always sent, `none` included:
    // the mux is spawned once, before the first byte, so the ask cannot come later (D600).
    dial: async (args) => {
      try {
        const answer = await calls.dial(clipDialCapInput(args))
        const { url, expiresAtMs, served, servedAudio, audioReason, startsAnywhere } = answer
        return {
          kind: 'dialed',
          url,
          expiresAtMs,
          ...(typeof served === 'string' ? { served } : {}),
          ...(typeof servedAudio === 'string' ? { servedAudio } : {}),
          ...(typeof audioReason === 'string' ? { audioReason } : {}),
          ...(startsAnywhere === true ? { startsAnywhere } : {}),
        }
      } catch (err) {
        return dialAnswerFromError(err)
      }
    },
    // Optional too, and a provider that does not answer has not restricted anything.
    rates: ({ deviceId, provider }) =>
      calls.options({ deviceId, provider }).then(
        ({ rates }) => rates,
        () => null,
      ),
  }
}
