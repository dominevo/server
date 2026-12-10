import { toRecord } from './viewer-ota-policy'

/**
 * The persisted state of the viewer OTA (`<userData>/viewer-ota/state.json`) and
 * its transitions, all pure. `active` is the version served now (null = the packed
 * copy); `pending` is downloaded and waits for the next reload or launch;
 * `probation` is a version applied but not yet proven to start.
 */
export interface ViewerOtaState {
  readonly active: string | null
  readonly previous: string | null
  readonly pending: string | null
  readonly probation: string | null
  readonly blacklist: readonly string[]
}

export const EMPTY_OTA_STATE: ViewerOtaState = {
  active: null,
  previous: null,
  pending: null,
  probation: null,
  blacklist: [],
}

function versionOrNull(value: unknown): string | null {
  return typeof value === 'string' && /^\d+(\.\d+)*$/.test(value) ? value : null
}

export function parseOtaState(raw: unknown): ViewerOtaState {
  const record = toRecord(raw)
  if (record === null) return EMPTY_OTA_STATE
  const listed = record['blacklist']
  const blacklist = Array.isArray(listed)
    ? listed.flatMap((v: unknown) => {
        const version = versionOrNull(v)
        return version === null ? [] : [version]
      })
    : []
  return {
    active: versionOrNull(record['active']),
    previous: versionOrNull(record['previous']),
    pending: versionOrNull(record['pending']),
    probation: versionOrNull(record['probation']),
    blacklist,
  }
}

export function withPending(state: ViewerOtaState, version: string): ViewerOtaState {
  return { ...state, pending: version }
}

/** The next document request serves the pending bundle: it becomes active, on probation. */
export function promotePending(state: ViewerOtaState): ViewerOtaState {
  if (state.pending === null) return state
  return {
    ...state,
    previous: state.active,
    active: state.pending,
    pending: null,
    probation: state.pending,
  }
}

/** The page reached its ready signal: the probation version is proven. */
export function confirmProbation(state: ViewerOtaState): ViewerOtaState {
  return state.probation === null ? state : { ...state, probation: null }
}

/** Take back the probation version: back to the previous one (or the packed copy), never again. */
export function rollBack(state: ViewerOtaState): ViewerOtaState {
  if (state.probation === null) return state
  return {
    ...state,
    active: state.previous,
    previous: null,
    probation: null,
    blacklist: state.blacklist.includes(state.probation)
      ? state.blacklist
      : [...state.blacklist, state.probation],
  }
}

/** The version directories worth keeping on disk: what is served, what it replaced, what waits. */
export function versionsToKeep(state: ViewerOtaState): ReadonlySet<string> {
  const keep = new Set<string>()
  for (const version of [state.active, state.previous, state.pending]) {
    if (version !== null) keep.add(version)
  }
  return keep
}
