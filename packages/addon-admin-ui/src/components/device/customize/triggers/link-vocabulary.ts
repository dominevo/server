/**
 * The event vocabulary of a link's source device, as the "Triggered by" row and its
 * dialog read it. A read that answered `null` is a device with no `event-emitter`
 * slice: an answered absence, so it declares no events, and is not a failed read.
 */
import {
  type FiredVocabularyRead,
  type FiredVocabularyState,
  firedVocabularyOf,
} from '../../../../pages/build/automation/fired-model'

const DECLARES_NONE: FiredVocabularyState = { kind: 'known', vocabulary: [] }

export function linkVocabularyOf(read: FiredVocabularyRead): FiredVocabularyState {
  return read.status === 'success' && read.data === null ? DECLARES_NONE : firedVocabularyOf(read)
}
