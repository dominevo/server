/** Hands a timed summary to `notification-send`, and says what the answer means for its window. */
import type {
  NotificationRaiseContentRefusal,
  NotificationRaiseInput,
  NotificationRaiseOutput,
} from '../../capabilities/notification-send.cap.js'
import { errMsg } from '../../utils/err-msg.js'
import { refusalReason } from '../chosen-destinations.js'
import { raiseDrawn } from '../raise-drawn.js'
import type { TimedSummarySendOutcome } from './summary-types.js'

const MINUTE_MS = 60_000
const RETRY_RATE_LIMITED_MS = 2 * MINUTE_MS
const RETRY_MAX_MS = 60 * MINUTE_MS

/** Refusals that no later try changes. */
const TARGET_GONE: readonly string[] = ['unknown-target', 'target-disabled', 'too-late']

/** What a summary says: everything of a raise but the parts the engine fills in. */
export type TimedSummaryRaiseMessage = Omit<
  NotificationRaiseInput,
  'occurrenceKey' | 'recipients' | 'notBefore' | 'notAfter'
>

export interface TimedSummaryRaiseDelivery {
  readonly occurrenceKey: string
  readonly targetId: string
  readonly message: TimedSummaryRaiseMessage
  readonly notAfter: number
}

function notStored(detail: string): TimedSummarySendOutcome {
  return { kind: 'owed', why: 'not-stored', detail, retryMs: MINUTE_MS }
}

function outcomeOf(output: NotificationRaiseOutput): TimedSummarySendOutcome {
  const [result] = output.results
  if (result === undefined) return notStored('no answer')
  if (result.status === 'queued' || result.status === 'duplicate') return { kind: 'settled' }
  if (result.status === 'failed') return notStored(result.error)
  const why = refusalReason(result.reason)
  if (TARGET_GONE.includes(result.reason)) return { kind: 'settled', why }
  if (result.reason === 'rate-limited') {
    const wait = result.retryAfterMs ?? RETRY_RATE_LIMITED_MS
    return { kind: 'owed', why, retryMs: Math.min(RETRY_MAX_MS, Math.max(MINUTE_MS, wait)) }
  }
  return { kind: 'owed', why, retryMs: RETRY_MAX_MS }
}

/** One raise for one target; a drawing the centre refuses is left out, never the message. */
export async function raiseTimedSummary(
  raise: (input: NotificationRaiseInput) => Promise<NotificationRaiseOutput>,
  delivery: TimedSummaryRaiseDelivery,
  onDrawingRefused: (refusal: NotificationRaiseContentRefusal | undefined) => void,
): Promise<TimedSummarySendOutcome> {
  const { occurrenceKey, targetId, message, notAfter } = delivery
  try {
    const input: NotificationRaiseInput = {
      ...message,
      occurrenceKey,
      recipients: [{ kind: 'target', targetId }],
      notAfter,
    }
    return outcomeOf(await raiseDrawn(raise, input, onDrawingRefused))
  } catch (err: unknown) {
    return notStored(errMsg(err))
  }
}
