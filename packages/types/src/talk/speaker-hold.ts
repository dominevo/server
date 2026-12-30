/**
 * A camera's speaker has ONE talker, whichever way the voice comes in (planning#1368, D1326).
 *
 * The provider of the `intercom` cap is the one place every talker passes: the live protocol, the
 * watch, WebRTC and the exports. It takes the speaker here before it touches the camera; whoever comes
 * second is refused, and the one who talks is never cut off. A holder nobody hears any more (its app
 * is gone, and nothing told the camera) can be replaced, so a lost client never keeps a speaker.
 */
import { DominevoError, ErrorI18nPayloadSchema, readErrorI18n } from '../i18n/dominevo-error.js'

/** From the start to the first sound: a peer connection takes seconds to come up. */
export const SPEAKER_FIRST_SOUND_MS = 15_000
/** After the last sound. */
export const SPEAKER_QUIET_MS = 5_000
/** A camera that is asleep has to wake first, but a start that hangs does not keep the speaker. */
export const SPEAKER_START_MS = 60_000
/**
 * So many frames in a row that the camera did not take, and a talker starts over: its turn may be over
 * without it knowing.
 */
export const TALK_REFUSED_IN_A_ROW_MAX = 25
/** How long the end of a holder nobody hears may take before the next one goes on. */
const END_WAIT_MAX_MS = 5_000

/** The hub answers it with 409, in the language of the request. */
export const SPEAKER_BUSY_CODE = 'intercom.speaker-busy'
const BUSY_TEXT = 'Someone is already talking through this camera'

export class SpeakerBusyError extends DominevoError {
  constructor() {
    super(SPEAKER_BUSY_CODE, undefined, BUSY_TEXT)
    this.name = 'SpeakerBusyError'
  }
}

/** The code in the answer of the hub's API, which has it under `data`. */
const codeInAnswer = (error: Error): string | null => {
  const data: unknown = Reflect.get(error, 'data')
  if (typeof data !== 'object' || data === null) return null
  const parsed = ErrorI18nPayloadSchema.safeParse(Reflect.get(data, 'i18n'))
  return parsed.success ? parsed.data.code : null
}

/**
 * Does this error say that somebody else is talking? The class does not survive the way from another
 * process or node, the code does; where a hop kept nothing but the message, the message says it.
 */
export const isSpeakerBusy = (error: unknown): boolean =>
  error instanceof Error &&
  ((readErrorI18n(error)?.code ?? codeInAnswer(error)) === SPEAKER_BUSY_CODE ||
    error.message.includes(BUSY_TEXT))

/** One talker's hold of the speaker. */
export interface SpeakerTurn {
  /** The camera is ready: from here on the talker has to be heard. */
  opened(): void
  /** Sound of this talker went to the camera. */
  heard(): void
  /** `false` once it was released, or replaced because nobody heard it: it must not go on. */
  held(): boolean
  /** Its end is done at the camera: the speaker is free. `false` when this turn did not hold it. */
  release(): boolean
}

interface Holder {
  readonly end: () => Promise<void>
  /** Until when it keeps the speaker without being heard. */
  until: number
}

async function endedWithin(end: () => Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms)
  })
  try {
    await Promise.race([end().catch(() => undefined), late])
  } finally {
    clearTimeout(timer)
  }
}

export class SpeakerHold {
  private holder: Holder | null = null

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Takes the speaker, or throws {@link SpeakerBusyError}. Decided before the first `await`: of two
   * that ask together one gets it.
   *
   * @param end ends this talker at the camera. Called only when it was silent for too long and
   *   somebody else wants the speaker, who waits for it.
   */
  async take(end: () => Promise<void>): Promise<SpeakerTurn> {
    const previous = this.holder
    if (previous !== null && this.now() < previous.until) throw new SpeakerBusyError()
    const holder: Holder = { end, until: this.now() + SPEAKER_START_MS }
    this.holder = holder
    if (previous !== null) await endedWithin(previous.end, END_WAIT_MAX_MS)
    const keepFor = (ms: number): void => {
      holder.until = this.now() + ms
    }
    return {
      opened: () => keepFor(SPEAKER_FIRST_SOUND_MS),
      heard: () => keepFor(SPEAKER_QUIET_MS),
      held: () => this.holder === holder,
      release: () => {
        if (this.holder !== holder) return false
        this.holder = null
        return true
      },
    }
  }
}
