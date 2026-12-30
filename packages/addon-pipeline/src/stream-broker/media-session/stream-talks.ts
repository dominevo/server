import type { HubMessage, MediaByeReason, MediaMessage, MediaRefusalWord } from '@dominevo/types'
import type { SessionLog } from './line-budget.js'
import type { StreamCommand } from './media-stream.js'
import type { SessionClock } from './session-clock.js'
import type { StreamGate } from './stream-gate.js'
import { VOICE_LATE_MAX_MS, type VoiceDrop, VoiceIntake } from './voice-intake.js'

export type TalkEnded = Extract<HubMessage, { t: 'talk.ended' }>
export type TalkEndWord = TalkEnded['reason']

/** Why a stream ends its talk; `connection-lost`: there is nobody to tell. */
export type TalkEndCause = 'stopped' | 'access-changed' | 'connection-lost' | 'failed'

/** The voice of one talk session, from a stream. */
export interface TalkVoice {
  /** One frame, in order. `lateMs` tells how late it is when its turn at the camera comes. */
  push(frame: Uint8Array, tooLate: () => boolean): void
  /** Ends the talk session, and gives the camera's speaker back. */
  end(cause: TalkEndCause): void
}

/** Where the talk sessions of the person of this connection are. */
export interface TalkDesk {
  /** Does this camera have a speaker? `false` too when that cannot be told now. */
  canTalk(camera: number): Promise<boolean>
  /**
   * Makes a stream the voice of the talk session the page opened with its gated request.
   * @param ended the session ended by itself. Called once, and not after {@link TalkVoice.end}.
   */
  begin(
    camera: number,
    talkSid: string,
    ended: (reason: TalkEndWord) => void,
  ): { readonly voice: TalkVoice } | { readonly refused: MediaRefusalWord }
}

export interface StreamTalksContext {
  readonly desk: TalkDesk | undefined
  readonly gate: Pick<StreamGate, 'mayPlay'>
  readonly clock: SessionClock
  readonly logger: SessionLog
  readonly say: (message: HubMessage) => void
}

export type TalkCommand = Extract<StreamCommand, { t: 'talk.start' | 'talk.stop' }>

export const isTalkCommand = (message: StreamCommand): message is TalkCommand =>
  message.t === 'talk.start' || message.t === 'talk.stop'

/** The stream a command is for. */
export interface TalkingStream {
  readonly camera: number
  /** Its pictures are live ones, and they are there. */
  readonly live: boolean
}

interface Talk {
  readonly camera: number
  readonly voice: TalkVoice
  readonly intake: VoiceIntake
  readonly dropped: Record<VoiceDrop, number>
}

function causeOf(end: MediaByeReason | 'carrier-lost'): TalkEndCause {
  switch (end) {
    case 'normal':
      return 'stopped'
    case 'carrier-lost':
      return 'connection-lost'
    case 'access-changed':
    case 'signed-out':
    case 'credential-expired':
      return 'access-changed'
    default:
      return 'failed'
  }
}

/**
 * Talking on the streams of one connection (planning#1368). The page opens a talk session with a
 * request the hub checks for the right to talk; `talk.start` names it, and from then on the voice
 * frames of the stream are its voice. It lasts as long as the live pictures of the stream do.
 */
export class StreamTalks {
  private readonly talks = new Map<number, Talk>()
  /** Which streams were told that the camera can be talked to. */
  private readonly offered = new Set<number>()

  constructor(private readonly context: StreamTalksContext) {}

  /** Finds out what `opened` says about talking, for this person and this camera. */
  async look(request: {
    readonly stream: number
    readonly camera: number
    readonly talk: boolean
  }): Promise<void> {
    const { desk, gate } = this.context
    if (desk === undefined || !request.talk || !gate.mayPlay(request.camera, 'talk')) return
    if (await desk.canTalk(request.camera)) this.offered.add(request.stream)
  }

  offers(stream: number): boolean {
    return this.offered.has(stream)
  }

  command(message: TalkCommand, { camera, live }: TalkingStream): void {
    const { stream } = message
    if (message.t === 'talk.stop') return this.end(stream, 'stopped')
    const refuse = (reason: MediaRefusalWord): void => {
      this.context.logger.info('media stream talk refused', {
        tags: { deviceId: camera },
        meta: { stream, reason },
      })
      this.context.say({ t: 'talk.refused', stream, reason })
    }
    const { desk, gate, clock } = this.context
    if (!gate.mayPlay(camera, 'talk')) return refuse('not-found')
    if (desk === undefined) return refuse('talk-unsupported')
    if (!live) return refuse('command-unsupported')
    if (this.talks.has(stream)) return refuse('busy')
    const begun = desk.begin(camera, message.talkSid, (reason) => {
      if (this.taken(stream) === null) return
      this.context.say({ t: 'talk.ended', stream, reason })
    })
    if ('refused' in begun) return refuse(begun.refused)
    const intake = new VoiceIntake(() => clock.now())
    const dropped = { malformed: 0, 'too-late': 0, 'too-fast': 0 }
    this.talks.set(stream, { camera, voice: begun.voice, intake, dropped })
    this.context.logger.info('media stream talk started', {
      tags: { deviceId: camera },
      meta: { stream },
    })
    this.context.say({ t: 'talk.started', stream })
  }

  /** A voice frame of the page. Without a talk it is one that was on the way when the talk ended. */
  heard(message: MediaMessage): void {
    const { stream, seq } = message.header
    const talk = this.talks.get(stream)
    if (talk === undefined) return
    const verdict = talk.intake.take(message)
    if (verdict.take) {
      talk.voice.push(message.payload, () => verdict.lateMs() > VOICE_LATE_MAX_MS)
    } else talk.dropped[verdict.why] += 1
    if (verdict.take || verdict.read) this.context.say({ t: 'talk.ack', stream, seq })
  }

  /** The page stops, or its stream does not show live pictures any more. */
  end(stream: number, cause: TalkEndCause): void {
    const ended = this.over(stream, cause)
    if (ended !== null) this.context.say(ended)
  }

  /** The stream is over. */
  forget(stream: number, cause: TalkEndCause): void {
    this.end(stream, cause)
    this.offered.delete(stream)
  }

  /** The connection ends. @returns what the page is still to be told, before the goodbye. */
  close(end: MediaByeReason | 'carrier-lost'): readonly TalkEnded[] {
    return [...this.talks.keys()].flatMap((stream) => this.over(stream, causeOf(end)) ?? [])
  }

  /** The talk of a stream, which has none from here on. Its end is logged where the session is. */
  private taken(stream: number): Talk | null {
    const talk = this.talks.get(stream)
    if (talk === undefined) return null
    this.talks.delete(stream)
    if (Object.values(talk.dropped).some((count) => count > 0)) {
      this.context.logger.info('media stream talk: some of the voice was not used', {
        tags: { deviceId: talk.camera },
        meta: { stream, ...talk.dropped },
      })
    }
    return talk
  }

  private over(stream: number, cause: TalkEndCause): TalkEnded | null {
    const talk = this.taken(stream)
    if (talk === null) return null
    talk.voice.end(cause)
    return { t: 'talk.ended', stream, reason: cause === 'connection-lost' ? 'failed' : cause }
  }
}
