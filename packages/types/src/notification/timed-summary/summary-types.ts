/**
 * What an addon gives the timed-summary engine (D1291), and what it gets to work with.
 *
 * `TRule` is the stored rule, `TConfig` what the rule says once it was checked, `TMessage` what is
 * sent (the engine never looks into it) and `TPerson` an account as the addon reads it.
 */
import type { NotificationTargetsRead } from '../../addon/notification-targets.js'
import type { NcSchedule } from '../../capabilities/notification-rules.cap.js'
import type { IScopedLogger } from '../../interfaces/logging.js'
import type { TimeSite } from '../../time/time-spec.js'
import type { DestinationMissReason } from '../chosen-destinations.js'
import type { ClosedWindow } from '../closed-window.js'

/** A window being handed over: which targets are done with, and since when it is being tried. */
export interface TimedSummaryProgress {
  readonly windowEndMs: number
  readonly firstTriedMs: number
  readonly settledTargetIds: readonly string[]
}

/** What the engine keeps with a rule. It is stored, so a restart goes on where the hub stopped. */
export interface TimedSummaryLedger {
  /** The end of the last window this rule is done with. */
  readonly generatedAt?: number | undefined
  readonly progress?: TimedSummaryProgress | undefined
  /** When a target last took a summary: a window with nothing to send does not move it. */
  readonly lastSentAt?: number | undefined
}

export interface TimedSummaryRule extends TimedSummaryLedger {
  readonly id: string
  /** The person the summary is for: its content is made for them and their access is checked. */
  readonly ownerUserId: string
  readonly enabled: boolean
  /** Grows with every change a person makes, never with a change of the ledger. */
  readonly rev: number
  readonly createdAt: number
}

export interface TimedSummaryPerson {
  readonly id: string
  readonly isAdmin: boolean
}

export interface TimedSummaryRules<TRule extends TimedSummaryRule> {
  readonly rules: readonly TRule[]
  /** The rows that could not be read as a rule. */
  readonly unreadable: readonly { readonly id: string }[]
}

/** The rules where they are stored. A failed read throws: it is never "there is no rule". */
export interface TimedSummaryStore<TRule extends TimedSummaryRule> {
  readonly list: () => Promise<TimedSummaryRules<TRule>>
  readonly get: (id: string) => Promise<TRule | null>
  /**
   * Changes the ledger of the rule as it is stored NOW, under the lock every other change of the
   * row takes, and nothing else of it. `false`: there is no such rule any more.
   */
  readonly note: (
    id: string,
    change: (ledger: TimedSummaryLedger) => TimedSummaryLedger,
  ) => Promise<boolean>
}

/** What a rule asks for. */
export interface TimedSummaryPlan<TConfig> {
  readonly config: TConfig
  /** The summary is due when a window of it CLOSES. */
  readonly schedule: NcSchedule
  /** The destinations the person chose; none = nothing is sent. */
  readonly targetIds: readonly string[]
}

export type TimedSummaryPlanRead<TConfig> =
  | { readonly ok: true; readonly plan: TimedSummaryPlan<TConfig> }
  /** The settings cannot be used; the fields are named in the log. */
  | { readonly ok: false; readonly fields: readonly string[] }

/** Whether the owner of a rule may be sent this summary now. `why` ends the sentence in the log. */
export type TimedSummaryAccess =
  | { readonly kind: 'allowed' }
  /** The window is closed unsent; the rule stays. */
  | { readonly kind: 'refused'; readonly why: string }
  /** The window stays owed. */
  | { readonly kind: 'unknown'; readonly why: string }

/** One rule and the window it owes. */
export interface TimedSummaryDue<TRule extends TimedSummaryRule, TConfig> {
  readonly rule: TRule
  readonly plan: TimedSummaryPlan<TConfig>
  readonly window: ClosedWindow
}

export interface TimedSummaryBuildInput<
  TRule extends TimedSummaryRule,
  TConfig,
  TPerson extends TimedSummaryPerson,
> extends TimedSummaryDue<TRule, TConfig> {
  readonly recipient: TPerson
  readonly nowMs: number
  /** Since when this window is tried: how long it already waited for what cannot be read. */
  readonly firstTriedMs: number
}

/**
 * What a window has to say. "Nothing" and "could not be read" are two different answers: the first
 * closes the window, the second leaves it owed.
 */
export type TimedSummaryContent<TMessage> =
  | {
      readonly kind: 'message'
      readonly message: TMessage
      /** For the log line of the hand-over (how many items). */
      readonly facts?: Readonly<Record<string, unknown>>
    }
  | { readonly kind: 'nothing'; readonly why: string }
  | { readonly kind: 'unread'; readonly why: string; readonly retryMs?: number }

/** One summary on its way to one target. */
export interface TimedSummaryDelivery<TRule extends TimedSummaryRule, TConfig, TMessage>
  extends TimedSummaryDue<TRule, TConfig> {
  /** Names the rule and the window: the door must drop a second one for the same target. */
  readonly occurrenceKey: string
  readonly targetId: string
  readonly message: TMessage
  /** Epoch ms: too late to be read after this. */
  readonly notAfter: number
}

export type TimedSummarySendOutcome =
  /** Done with this target; with `why` it did not take the summary and never will. */
  | { readonly kind: 'settled'; readonly why?: DestinationMissReason }
  | {
      readonly kind: 'owed'
      readonly why: DestinationMissReason
      readonly detail?: string
      readonly retryMs: number
    }

export interface TimedSummarySource<
  TRule extends TimedSummaryRule,
  TConfig,
  TMessage,
  TPerson extends TimedSummaryPerson,
> {
  /** What the summary is called in the log: `calendar digest`. */
  readonly name: string
  /** Starts every occurrence key. Changing it sends again what is still owed. */
  readonly keyPrefix: string
  /** How long a closed window stays owed. */
  readonly lookbackMs: number
  readonly store: TimedSummaryStore<TRule>
  readonly plan: (rule: TRule) => TimedSummaryPlanRead<TConfig>
  /** Everybody NOW. A throw: could not be read. */
  readonly people: () => Promise<readonly TPerson[]>
  /** `undefined`: there is no such person any more. */
  readonly accessOf: (person: TPerson | undefined) => TimedSummaryAccess
  readonly build: (
    input: TimedSummaryBuildInput<TRule, TConfig, TPerson>,
  ) => Promise<TimedSummaryContent<TMessage>>
  readonly targets: () => Promise<NotificationTargetsRead>
  /**
   * Its door must drop a second message with the same `occurrenceKey` for the same target: a send
   * that did not answer in time may have gone out, and is asked again under that key.
   */
  readonly send: (
    delivery: TimedSummaryDelivery<TRule, TConfig, TMessage>,
  ) => Promise<TimedSummarySendOutcome>
  readonly logger: IScopedLogger
  readonly now: () => number
  /**
   * How long one call of the store, `people`, `build`, `targets` or `send` may take; 60 s when
   * absent. A call over it leaves its window owed, and the other rules go on.
   */
  readonly callLimitMs?: number
  /** A window that closed at or before this is not owed. Absent = every window in the lookback is. */
  readonly floorMs?: (rule: TRule) => number
  /** The device a rule is about: every log line of the rule carries it. */
  readonly deviceIdOf?: (rule: TRule) => number | undefined
  /** The site whose season or holiday a schedule's `modes` reads. */
  readonly site?: () => TimeSite | undefined
}
