import type { IDeviceRuntimeState } from '@dominevo/types'

/**
 * A number the CCU could not be asked for again is no longer shown: an old measurement looks like a
 * fresh one. `lastFetchedAt` stays the time of the last real reading, and a slice that never had a
 * value is left as it is, so nothing is made up.
 */
type ReadingState = Pick<IDeviceRuntimeState, 'getCapState' | 'setCapState' | 'patchCapState'>

/** For a field the cap declares nullable. */
export function blankReading(state: ReadingState, capName: string, field: string): void {
  const known = state.getCapState(capName)?.[field]
  if (known === undefined || known === null) return
  state.patchCapState(capName, { [field]: null })
}

/** For a field the cap declares optional. */
export function dropReading(state: ReadingState, capName: string, field: string): void {
  const slice = state.getCapState(capName)
  if (slice?.[field] === undefined) return
  const rest = Object.entries(slice).filter(([name]) => name !== field)
  state.setCapState(capName, Object.fromEntries(rest))
}
