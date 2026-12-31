/**
 * What a view does when its stream, its connection or its decoder lets it down. It decides which of the
 * ways of the view is taken, and has none of its own.
 */
import type { Acquired, ConnectionEnd } from '../connection'
import type { DecoderAnswers } from '../sink'
import { afterRefusal } from './after-refusal'
import type { ClipsOfView } from './clips-of-view'
import { type Failure, failureOf, type HandOverReason, isDenied, isQuietEnd } from './reasons'
import type { StreamBeside } from './stream-beside'
import type { UnknownCamera } from './unknown-camera'
import type { Refusal, StreamFailure, ViewStream } from './view-stream'
import type { WakePass } from './wake-pass'

export interface StreamFaultsInput {
  readonly answers: DecoderAnswers
  readonly wake: WakePass
  readonly unknown: Pick<UnknownCamera, 'said'>
  readonly beside: () => Pick<StreamBeside, 'now' | 'failed'>
  readonly clips: () => Pick<ClipsOfView, 'current'>
  readonly main: () => ViewStream | null
  readonly isHidden: () => boolean
  /** Changes when the page went on to something else. */
  readonly attempt: () => number
  readonly closeMain: () => void
  readonly closeStreams: () => void
  /** The video element is about to lose its picture, and then does. */
  readonly drops: () => void
  readonly failed: (failure: Failure, of?: 'view' | 'link') => void
  readonly denied: (reason: string) => void
  /** @returns `false`: the page heard it, and went on to something else. */
  readonly removesPicture: () => boolean
  readonly ends: (reason: string, isFinal: boolean) => void
  readonly leaves: (reason: HandOverReason, detail?: string) => void
  readonly isInterrupted: () => void
  /** It was no failure. */
  readonly excused: () => void
  readonly isWaking: () => void
  readonly attach: () => void
  readonly tryAgainIn: (ms: number) => void
}

export class StreamFaults {
  constructor(private readonly input: StreamFaultsInput) {}

  notConnected(taken: Extract<Acquired, { ok: false }>): void {
    const { input } = this
    if (taken.kind === 'cannot') return input.leaves(taken.limit)
    if (taken.kind === 'forbidden') return input.denied('scope')
    input.failed({ reason: taken.failure, detail: taken.detail, leastMs: 0 }, 'link')
  }

  /**
   * The buffer or the decoder gave up: another player in the same element, made with the next stream.
   * Not before: an element that fails at once would fail again and again, without the pause.
   */
  broken(detail: string, codec: string | null): void {
    const { input } = this
    const attempt = input.attempt()
    const clip = input.clips().current
    // A decoder that said yes and broke, and never showed it can, is not asked for the same again.
    if (codec !== null) input.answers.failed(codec)
    input.closeStreams()
    input.drops()
    if (clip !== null) return clip.broken(detail)
    if (attempt === input.attempt()) {
      input.failed({ reason: 'buffer-error', detail, leastMs: 0 })
    }
  }

  streamFailed(stream: ViewStream, failure: StreamFailure): void {
    const { input } = this
    if (failure.kind === 'refused' && isDenied(failure.refusal.reason)) {
      const { reason } = failure.refusal
      if (reason !== 'not-found') return input.denied(reason)
      return input.removesPicture() ? input.unknown.said(stream.connection) : undefined
    }
    const beside = input.beside()
    if (beside.now?.stream === stream) return beside.failed(failure)
    if (input.main() !== stream) return
    const attempt = input.attempt()
    input.closeMain()
    if (attempt !== input.attempt()) return
    if (failure.kind === 'lost') return this.lost(failure.end)
    if (failure.kind === 'refused') return this.refused(stream, failure.refusal)
    input.failed(failureOf(failure))
  }

  private refused(stream: ViewStream, refusal: Refusal): void {
    const { input } = this
    const { answers, wake } = input
    const { reason } = refusal
    const next = afterRefusal({ refusal, stream, answers, wake })
    switch (next.does) {
      case 'fails':
        return input.failed(next.failure)
      case 'ends':
        return input.ends(reason, next.isFinal)
      case 'leaves':
        return input.leaves('command', reason)
      case 'opens':
        input.excused()
        return input.attach()
      case 'sleeps': {
        const { againInMs, isWaking } = next
        input.excused()
        if (againInMs === null) return input.ends(reason, false)
        if (isWaking) input.isWaking()
        return input.tryAgainIn(againInMs)
      }
    }
  }

  private lost(end: ConnectionEnd): void {
    const { input } = this
    if (!isQuietEnd(end) || input.isHidden()) {
      return input.failed(failureOf({ kind: 'lost', end }), 'link')
    }
    input.closeStreams()
    input.isInterrupted()
    input.attach()
  }
}
