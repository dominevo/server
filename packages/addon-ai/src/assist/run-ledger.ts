/** What one run in flight holds, and what each model it asked has used (planning#1520, #1665). */
import type {
  AiAssistFailure,
  AiAssistReach,
  AiModelPreparation,
  LlmErrorCode,
} from '@dominevo/types'
import { NOTHING_SPENT, type SpentTokens } from './bounds.js'
import type { OwnAccountName } from '../own/own-calls.js'
import type { HomeCallRan } from './home-functions.js'

/** One model asked by a run: it has a usage row of its own. */
export interface Attempt {
  calls: number
  tokens: SpentTokens
  lastErrorCode: LlmErrorCode | null
  /** The functions of the home it used. */
  functions: readonly HomeCallRan[]
  /** Its last call ended before a word, in a way that says nothing about the next model. */
  passed: boolean
}

/** One run in flight, under the person's own `requestId`. */
export interface LiveRun {
  cancelled: boolean
  /** The engine call running now; a run that repairs makes two, one after the other. */
  engineId: string | null
  /** Stops a run that holds its own stream (a chat); `null` = `engineId` is how it is stopped. */
  stop: (() => void) | null
  /** The model asked now. */
  attempt: Attempt
  /** The person has read a word, or was asked about a change: nobody else answers from here. */
  settled: boolean
  /** The destination online it was sent to first: a yes that named none covers no other. */
  onlineAsked: string | null
  /** The account of the person's own it runs on now; `null` = one of the house. */
  own: OwnAccountName | null
  /** The account may not be used any more: nobody of the person's stopped it. */
  withdrawn: boolean
}

export function newAttempt(): Attempt {
  return {
    calls: 0,
    tokens: NOTHING_SPENT,
    lastErrorCode: null,
    functions: [],
    passed: false,
  }
}

type NotAvailable = Extract<AiAssistFailure, { status: 'unavailable' }>

/** The model at home is on its way: a reason of its own, with how far it is. */
export function preparingFailure(preparation: AiModelPreparation | undefined): NotAvailable {
  return {
    status: 'unavailable',
    reason: 'model-preparing',
    progress: preparation?.state === 'preparing' ? preparation.progress : null,
  }
}

export function isPreparing(result: { readonly status: string }): result is NotAvailable {
  return (
    result.status === 'unavailable' && 'reason' in result && result.reason === 'model-preparing'
  )
}

/** One call ended: what it used, and whether the next model may be asked instead. */
export function noteCall(
  run: LiveRun,
  reach: AiAssistReach,
  spent: SpentTokens,
  errorCode: LlmErrorCode | null,
): void {
  const { attempt } = run
  run.attempt = {
    ...attempt,
    tokens: {
      inputTokens: attempt.tokens.inputTokens + spent.inputTokens,
      outputTokens: attempt.tokens.outputTokens + spent.outputTokens,
    },
    lastErrorCode: errorCode,
    passed: run.own === null ? passes(reach, errorCode) : passesFromOwn(errorCode),
  }
}

/**
 * Which failures leave the question to the next model: a service that takes no more requests now,
 * a machine of the house that is off, and a model still on its way to its node. A service online
 * that is down is told as an error: to answer from another one without a word would hide it.
 */
function passes(reach: AiAssistReach, code: LlmErrorCode | null): boolean {
  if (code === 'preparing') return true
  return code === 'rate-limited' || (code === 'unavailable' && reach === 'hub-local')
}

/**
 * An account of the person's own that did not answer leaves the question to the next one, however it
 * failed: they are told which was passed over (`ownPassedOver`). A refusal is an answer.
 */
function passesFromOwn(code: LlmErrorCode | null): boolean {
  return code !== null && code !== 'refusal'
}
