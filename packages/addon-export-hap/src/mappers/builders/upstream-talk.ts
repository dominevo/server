/**
 * The voice of the Home app on its way to a camera's speaker: the talk session at the `intercom` cap
 * that the microphone frames of one HomeKit stream go to.
 *
 * The session opens with the first frame. The provider owns decode, resample and encode; the frames go
 * on as they came. A push that failed, and as many frames in a row that the camera did not take as
 * `TalkRetry` allows, end the session by its id; a frame asks for the next one when `TalkRetry` says so.
 * So a talker whose turn was given to somebody else after a silence is heard again, without a restart
 * of the stream.
 */
import { type IScopedLogger, isSpeakerBusy, TalkRetry } from '@dominevo/types'
import type { StreamDropReason } from './stream-telemetry.js'

export interface UpstreamTalkFrame {
  readonly sessionId: string
  readonly audioBase64: string
  readonly codec: 'opus'
  readonly sampleRate: number
  readonly channels: 1
  readonly sequenceNumber: number
}

/** The slice of the device's `intercom` cap this drives. */
export interface UpstreamIntercom {
  startTalkSession(input: Record<string, never>): Promise<{ sessionId: string }>
  pushTalkAudio(input: UpstreamTalkFrame): Promise<{ accepted: boolean }>
  endTalkSession(input: { readonly sessionId: string }): Promise<unknown>
}

export interface UpstreamTalkDeps {
  /** `undefined`: the camera has no speaker. */
  readonly intercom: () => UpstreamIntercom | undefined
  /** Tagged with the device. */
  readonly logger: IScopedLogger
  readonly dropped: (reason: StreamDropReason) => void
}

type LogExtra = Parameters<IScopedLogger['info']>[1]

type TalkState =
  | { readonly kind: 'idle' }
  /** Set before the first `await`: some 50 frames a second arrive while a start is on its way. */
  | { readonly kind: 'opening' }
  | { readonly kind: 'open'; readonly sessionId: string }
  /** The camera has no speaker, or the stream is over: it is not asked again. */
  | { readonly kind: 'no-speaker' }
  | { readonly kind: 'over' }

const IDLE: TalkState = { kind: 'idle' }

const errorOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export class UpstreamTalk {
  private state: TalkState = IDLE
  private readonly retry = new TalkRetry()
  private sequence = 0

  constructor(private readonly deps: UpstreamTalkDeps) {}

  /** The number of the newest frame that was sent to the camera. */
  get lastSequence(): number {
    return this.sequence
  }

  /** One Opus frame. Never throws. @returns whether it was sent to the camera. */
  async push(opus: Buffer, sampleRate: number): Promise<boolean> {
    this.retry.sound()
    if (this.state.kind === 'idle' && this.retry.due()) await this.open()
    const { state } = this
    const intercom = this.deps.intercom()
    if (state.kind !== 'open' || intercom === undefined) {
      this.deps.dropped('upstream-no-talk-session')
      return false
    }
    const { sessionId } = state
    this.sequence += 1
    const sequenceNumber = this.sequence
    try {
      const { accepted } = await intercom.pushTalkAudio({
        ...{ sessionId, sequenceNumber, sampleRate },
        ...{ audioBase64: opus.toString('base64'), codec: 'opus', channels: 1 },
      })
      if (accepted) {
        if (this.isOn(sessionId)) this.retry.accepted()
        return true
      }
      await this.refused(sessionId)
    } catch (err) {
      this.deps.dropped('upstream-push-failed')
      this.say('export-hap: intercom.pushTalkAudio failed, the talk starts over', {
        meta: { sequenceNumber, error: errorOf(err) },
      })
      await this.startOver(sessionId)
    }
    return true
  }

  /** The stream is over: a frame that still arrives opens nothing. */
  async close(): Promise<void> {
    const { state } = this
    this.state = { kind: 'over' }
    if (state.kind === 'open') await this.endAtCamera(state.sessionId)
  }

  /** Answers of frames sent before the session changed say nothing about the one that is on. */
  private isOn(sessionId: string): boolean {
    return this.state.kind === 'open' && this.state.sessionId === sessionId
  }

  private async refused(sessionId: string): Promise<void> {
    this.deps.dropped('upstream-push-failed')
    if (!this.isOn(sessionId)) return
    if (!this.retry.refused()) return
    this.say('export-hap: the camera does not take the sound, the talk starts over')
    await this.startOver(sessionId)
  }

  /** Once, and not again for every session that ends the same way. */
  private say(text: string, extra?: LogExtra): void {
    this.deps.logger[this.retry.repeats ? 'debug' : 'info'](text, extra)
  }

  private async startOver(sessionId: string): Promise<void> {
    if (!this.isOn(sessionId)) return
    this.state = IDLE
    this.retry.ended()
    await this.endAtCamera(sessionId)
  }

  private async open(): Promise<void> {
    const { logger } = this.deps
    const intercom = this.deps.intercom()
    if (intercom === undefined) {
      this.state = { kind: 'no-speaker' }
      logger.debug('export-hap: intercom cap not exposed by device — skipping talk-back')
      return
    }
    const opening: TalkState = { kind: 'opening' }
    this.state = opening
    try {
      const { sessionId } = await intercom.startTalkSession({})
      // The stream ended meanwhile: nobody would end this session.
      if (this.state !== opening) return await this.endAtCamera(sessionId)
      this.retry.opened()
      this.state = { kind: 'open', sessionId }
      this.say('export-hap: intercom talk session opened')
    } catch (err) {
      if (!isSpeakerBusy(err)) {
        const meta = { error: errorOf(err) }
        logger.warn('export-hap: intercom.startTalkSession failed', { meta })
      } else if (this.retry.busy()) {
        logger.info('export-hap: somebody else talks through the camera, waiting for the speaker')
      }
      if (this.state !== opening) return
      this.state = IDLE
      this.retry.notOpened()
    }
  }

  private async endAtCamera(sessionId: string): Promise<void> {
    const { logger } = this.deps
    try {
      await this.deps.intercom()?.endTalkSession({ sessionId })
      this.say('export-hap: intercom talk session closed')
    } catch (err) {
      logger.debug('export-hap: intercom.endTalkSession failed (continuing)', {
        meta: { error: errorOf(err) },
      })
    }
  }
}
