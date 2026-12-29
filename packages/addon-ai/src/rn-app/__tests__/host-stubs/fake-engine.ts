/**
 * A fake assistant: the part of the kit's `useKitAi` the chat calls, steered by a spec (and by the pictures of the
 * app). It answers what it is told to, when it is told to, and like the kit it reports a cancelled run as `cancelled`.
 */
import type {
  AiAbilityChoices,
  AiAvailability,
  AiChatChoice,
  AiChatInput,
  AiChatResult,
  AiConsentAnswer,
  AiDone,
  AiFailure,
  AiLimits,
  AiReach,
  AiRequirement,
  AiRun,
} from '@dominevo/viewer-kit'
import type { ChatAi } from '../../chat-session.js'

const LIMITS: AiLimits = {
  contextTokens: null,
  maxInputChars: 6000,
  maxOutputChars: 4000,
  maxBatch: 1,
}

export interface FakeRun {
  readonly input: AiChatInput
  cancelled: boolean
  readonly settle: (outcome: AiDone<AiChatResult> | AiFailure) => void
}

export class FakeEngine implements ChatAi {
  runs: FakeRun[] = []
  consentAsked = 0
  answer: AiAvailability = this.ready()
  /** What was asked, each time a tap asked for a consent. */
  consentsFor: AiRequirement[] = []
  /** Absent, as on an older viewer, until `offer`. */
  chatChoices?: () => readonly AiAbilityChoices[]
  /** What is said of a model that is not in the list. */
  unlisted: AiAvailability = { state: 'unavailable', reason: 'model-not-available' }
  private offered: readonly AiChatChoice[] = []
  private giveConsent: (answer: AiConsentAnswer) => void = () => undefined

  ready(limits: Partial<AiLimits> = {}, reach: AiReach = 'hub-local'): AiAvailability {
    return {
      state: 'available',
      reach,
      limits: { ...LIMITS, ...limits },
      capabilities: { structured: 'validated', incremental: true, offline: false, images: null },
    }
  }

  /** A viewer that lets the person pick, and whom. */
  offer(offered: readonly AiChatChoice[]): void {
    this.offered = offered
    const listed = offered.length === 0 ? [] : [{ ability: 'chat', choices: offered } as const]
    this.chatChoices = () => listed
  }

  model(id: string, label: string, more: Partial<AiChatChoice> = {}): AiChatChoice {
    const reach = more.reach ?? 'hub-local'
    return {
      id,
      label,
      reach,
      provider: null,
      owner: 'house',
      usesYourData: false,
      images: null,
      abilities: ['chat'],
      features: [],
      contextTokens: null,
      takesExt: false,
      availability: this.ready({}, reach),
      ...more,
    }
  }

  availability = (requirement?: AiRequirement): AiAvailability => {
    const picked = requirement?.task === 'chat' ? (requirement.choice?.chat ?? 'auto') : 'auto'
    if (picked === 'auto') return this.answer
    const found = this.offered.find(({ id }) => id === picked)
    return found?.availability ?? this.unlisted
  }

  requestConsent = (requirement?: AiRequirement): Promise<AiConsentAnswer> => {
    this.consentAsked += 1
    if (requirement !== undefined) this.consentsFor.push(requirement)
    return new Promise((resolve) => {
      this.giveConsent = resolve
    })
  }

  consent(answer: AiConsentAnswer): void {
    if (answer === 'granted') this.answer = this.ready({}, 'hub-cloud')
    this.giveConsent(answer)
  }

  chat = (input: AiChatInput): AiRun<AiChatResult> => {
    let settle: FakeRun['settle'] = () => undefined
    const result = new Promise<AiDone<AiChatResult> | AiFailure>((resolve) => {
      settle = resolve
    })
    const run: FakeRun = { input, cancelled: false, settle }
    this.runs.push(run)
    input.onProgress({ phase: 'thinking', text: '' })
    return {
      result,
      cancel: () => {
        run.cancelled = true
        settle({ status: 'cancelled' })
      },
    }
  }

  private last(): FakeRun {
    const run = this.runs.at(-1)
    if (run === undefined) throw new Error('nothing was asked')
    return run
  }

  write(text: string): void {
    this.last().input.onProgress({ phase: 'writing', text })
  }

  finish(text: string, extra: Partial<AiDone<AiChatResult>> = {}): void {
    const reach = this.answer.state === 'available' ? this.answer.reach : 'hub-local'
    this.last().settle({
      status: 'done',
      reach,
      text,
      truncated: false,
      droppedTurns: 0,
      ...extra,
    })
  }

  fail(failure: AiFailure): void {
    this.last().settle(failure)
  }
}
