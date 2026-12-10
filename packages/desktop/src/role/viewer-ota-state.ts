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
  /** Launches that found `probation` still set and did not follow a clean quit. */
  readonly probationLaunches: number
  /** The shell quit cleanly while `probation` was set: the next launch is not an unproven one. */
  readonly cleanShutdown: boolean
  readonly blacklist: readonly string[]
}

/** The newest blacklisted versions kept; the file must not grow without bound. */
export const MAX_BLACKLIST = 20

export const EMPTY_OTA_STATE: ViewerOtaState = {
  active: null,
  previous: null,
  pending: null,
  probation: null,
  probationLaunches: 0,
  cleanShutdown: false,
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
    probationLaunches:
      typeof record['probationLaunches'] === 'number' && record['probationLaunches'] >= 0
        ? Math.floor(record['probationLaunches'])
        : 0,
    cleanShutdown: record['cleanShutdown'] === true,
    blacklist: blacklist.slice(-MAX_BLACKLIST),
  }
}

export function withPending(state: ViewerOtaState, version: string): ViewerOtaState {
  return { ...state, pending: version }
}

/** The next document request serves the pending bundle: it becomes active, on probation. */
export function promotePending(state: ViewerOtaState): ViewerOtaState {
  // A bundle still on probation is not replaced by another one: it was never proven.
  if (state.pending === null || state.probation !== null) return state
  return {
    ...state,
    previous: state.active,
    active: state.pending,
    pending: null,
    probation: state.pending,
    probationLaunches: 0,
    cleanShutdown: false,
  }
}

/** The page reached its ready signal: the probation version is proven. */
export function confirmProbation(state: ViewerOtaState): ViewerOtaState {
  return state.probation === null
    ? state
    : { ...state, probation: null, probationLaunches: 0, cleanShutdown: false }
}

/** Take back the probation version: back to the previous one (or the packed copy), never again. */
export function rollBack(state: ViewerOtaState): ViewerOtaState {
  if (state.probation === null) return state
  return {
    ...state,
    active: state.previous,
    previous: null,
    probation: null,
    probationLaunches: 0,
    cleanShutdown: false,
    blacklist: (state.blacklist.includes(state.probation)
      ? state.blacklist
      : [...state.blacklist, state.probation]
    ).slice(-MAX_BLACKLIST),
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

/** The shell is quitting cleanly: whatever is on probation did not crash the app. */
export function noteCleanShutdown(state: ViewerOtaState): ViewerOtaState {
  return state.probation === null ? state : { ...state, cleanShutdown: true }
}

/** Launches that find a probation version unproven, before the bundle is given up. */
export const MAX_UNPROVEN_LAUNCHES = 2

export type LaunchVerdict =
  | { readonly kind: 'none' }
  | { readonly kind: 'clean-quit'; readonly state: ViewerOtaState }
  | { readonly kind: 'unproven'; readonly state: ViewerOtaState }
  | { readonly kind: 'give-up' }

/** What a launch that finds `probation` set means: a clean quit is not counted, a crash is. */
export function assessLaunch(state: ViewerOtaState): LaunchVerdict {
  if (state.probation === null) return { kind: 'none' }
  if (state.cleanShutdown) return { kind: 'clean-quit', state: { ...state, cleanShutdown: false } }
  const launches = state.probationLaunches + 1
  if (launches >= MAX_UNPROVEN_LAUNCHES) return { kind: 'give-up' }
  return { kind: 'unproven', state: { ...state, probationLaunches: launches } }
}
