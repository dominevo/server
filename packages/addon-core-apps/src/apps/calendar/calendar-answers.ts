/**
 * calendar-answers — whether the hub has answered what the Calendar needs to judge an event (its calendars, and who
 * this session is), pure. A tap before the answer waits; a read that FAILED or cannot run (offline) is a fact too: the
 * event opens read-only with an honest "cannot check right now", never as "not listed" and never silence.
 */
export type AnswerState = 'pending' | 'answered' | 'unavailable'

/** The part of a query result the verdict reads. */
export interface QueryAnswer {
  readonly hasData: boolean
  readonly isError: boolean
  /** The read is waiting for the network. */
  readonly paused: boolean
}

export function answerOf(query: QueryAnswer): AnswerState {
  if (query.hasData) return 'answered'
  if (query.isError || query.paused) return 'unavailable'
  return 'pending'
}

/** All answered, or what is missing: an unavailable read outweighs a pending one (it is already a fact). */
export function combineAnswers(states: readonly AnswerState[]): AnswerState {
  if (states.includes('unavailable')) return 'unavailable'
  if (states.includes('pending')) return 'pending'
  return 'answered'
}
