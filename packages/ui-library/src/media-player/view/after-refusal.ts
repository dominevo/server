/** What a view does after the hub said no to its `open`. It decides, and does nothing itself. */
import type { DecoderAnswers } from '../sink'
import { type Failure, failureOf, verdictOf } from './reasons'
import type { Refusal, ViewStream } from './view-stream'
import { WAKING_ASK_MS, type WakePass } from './wake-pass'

export type AfterRefusal =
  | { readonly does: 'fails'; readonly failure: Failure }
  | { readonly does: 'ends'; readonly isFinal: boolean }
  /** To the other transport. */
  | { readonly does: 'leaves' }
  /** It was only looked at, over a connection that is known to live by now. */
  | { readonly does: 'opens' }
  /** The camera sleeps: that is no failure. `null`: nothing is tried until a person asks. */
  | {
      readonly does: 'sleeps'
      readonly againInMs: number | null
      /** The hub said that it wakes the camera, on a stream that was lost. */
      readonly isWaking: boolean
    }

export interface RefusedOpen {
  readonly refusal: Refusal
  readonly stream: Pick<ViewStream, 'intent' | 'startsRecorded'>
  readonly answers: Pick<DecoderAnswers, 'forgive'>
  readonly wake: Pick<WakePass, 'isUnused' | 'isWaking'>
}

export function afterRefusal({ refusal, stream, answers, wake }: RefusedOpen): AfterRefusal {
  const { reason, codec, retryAfterS } = refusal
  // The hub has no other stream for a decoder that broke once: it says so, or keeps asking about it.
  const isOfTheDecoder = reason === 'codec-unsupported' || reason === 'codec-unasked'
  if (isOfTheDecoder && answers.forgive(codec ?? undefined)) {
    return { does: 'fails', failure: { reason: 'buffer-error', detail: reason, leastMs: 0 } }
  }
  switch (verdictOf(reason)) {
    case 'missing':
      // The other transport is no answer to a recording that this hub cannot send here.
      return stream.startsRecorded ? { does: 'ends', isFinal: true } : { does: 'leaves' }
    case 'final':
      return { does: 'ends', isFinal: true }
    case 'asleep':
      return sleeps(stream.intent === 'glance', wake, retryAfterS)
    case 'failure':
      return { does: 'fails', failure: failureOf({ kind: 'refused', refusal }) }
  }
}

function sleeps(
  wasGlance: boolean,
  { isUnused, isWaking }: RefusedOpen['wake'],
  retryAfterS: number | null,
): AfterRefusal {
  if (wasGlance && isUnused) return { does: 'opens' }
  if (wasGlance && isWaking) return { does: 'sleeps', againInMs: WAKING_ASK_MS, isWaking: true }
  const againInMs = retryAfterS === null ? null : retryAfterS * 1000
  return { does: 'sleeps', againInMs, isWaking: false }
}
