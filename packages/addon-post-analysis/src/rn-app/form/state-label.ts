/**
 * state-label — the ONE shared dictionary of state labels (`stateLabel` in `@dominevo/types`, R7):
 * the device-state and scene words the rule editors show, the same the admin UI reads.
 */
import { stateLabel } from '@dominevo/types/client'

/** The human label of a stored state word in the app's language (Italian, else English), or the word itself. */
export function stateLabelFor(key: string, language: string | undefined): string {
  return stateLabel(key, language?.toLowerCase().startsWith('it') === true ? 'it' : 'en')
}
