/**
 * media-found-tvs — the pure part of the TVs found on the network (administrators only): what the
 * hub's search answered, read defensively, what the group says for it, and which rows it draws while
 * TVs are being added. "None found" is said only of a search that finished and asked every add-on
 * that is on; the ones switched off are named beside it.
 */
import type {
  AddFoundTvRefusal,
  CastTarget,
  FoundTv,
  TvProviderAvailability,
  TvSearch,
  TvSearchState,
} from '@dominevo/types'

export type { FoundTv, TvSearch }

type Wire = Readonly<Record<string, unknown>>
const isWire = (raw: unknown): raw is Wire => typeof raw === 'object' && raw !== null
const str = (raw: unknown): string | null => (typeof raw === 'string' ? raw : null)
const num = (raw: unknown): number | null =>
  typeof raw === 'number' && Number.isFinite(raw) ? raw : null

const STATES: ReadonlySet<string> = new Set(['idle', 'searching', 'finished', 'failed'])
const isState = (raw: unknown): raw is TvSearchState => typeof raw === 'string' && STATES.has(raw)
const PROVIDERS: ReadonlySet<string> = new Set(['available', 'off', 'none', 'unknown'])
const isAvailability = (raw: unknown): raw is TvProviderAvailability =>
  typeof raw === 'string' && PROVIDERS.has(raw)

function parseFound(raw: unknown): FoundTv | null {
  if (!isWire(raw)) return null
  const id = str(raw.id)
  const name = str(raw.name)
  if (id === null || name === null) return null
  const addonId = str(raw.addonId) ?? ''
  return {
    id,
    name,
    model: str(raw.model),
    addonId,
    addonName: str(raw.addonName) ?? addonId,
    playsVideo: raw.playsVideo === true ? true : null,
  }
}

const names = (raw: unknown): readonly string[] =>
  Array.isArray(raw) ? raw.filter((name): name is string => typeof name === 'string') : []

/** The search as the hub told it; `null` when it told nothing readable. */
export function parseTvSearch(raw: unknown): TvSearch | null {
  if (!isWire(raw) || !isState(raw.state)) return null
  return {
    state: raw.state,
    startedAt: num(raw.startedAt),
    finishedAt: num(raw.finishedAt),
    providers: isAvailability(raw.providers) ? raw.providers : 'unknown',
    found: Array.isArray(raw.found)
      ? raw.found.map(parseFound).filter((tv): tv is FoundTv => tv !== null)
      : null,
    notSearched: names(raw.notSearched),
    switchedOff: names(raw.switchedOff),
  }
}

/** A read that left before a newer search began says nothing of that one: the newer stays. */
export function newerSearch(known: TvSearch | null, read: TvSearch | null): TvSearch | null {
  const isOlder =
    typeof known?.startedAt === 'number' &&
    typeof read?.startedAt === 'number' &&
    read.startedAt < known.startedAt
  return isOlder ? known : read
}

/** Whether this opening of the sheet has its search: asked for, running or over, or not accepted. */
export type SearchPhase = 'starting' | 'started' | 'refused'

export interface FoundNoteInput {
  readonly phase: SearchPhase
  /** The last read of the search failed. */
  readonly readFailed: boolean
  readonly search: TvSearch | null
}

/** What the group says besides its rows; `null` when the rows say it all. */
export type FoundNote =
  | 'searching'
  | 'nothing'
  | 'partial'
  | 'failed'
  | 'unknown'
  | 'no-addon'
  | 'addon-off'

export function foundNote({ phase, readFailed, search }: FoundNoteInput): FoundNote | null {
  if (phase === 'starting') return 'searching'
  if (phase === 'refused' || readFailed || search === null) return 'unknown'
  if (search.state === 'searching') return 'searching'
  if (search.state === 'failed') return 'failed'
  if (search.state === 'idle' || search.found === null) return 'unknown'
  if (search.notSearched.length > 0) return 'partial'
  if (search.found.length > 0) return null
  switch (search.providers) {
    case 'none':
      return 'no-addon'
    case 'off':
      return 'addon-off'
    case 'unknown':
      return 'unknown'
    case 'available':
      return 'nothing'
  }
}

/** One TV somebody asked to add, kept with what was found of it: a later search may not list it. */
export type FoundTvAdd =
  | { readonly tv: FoundTv; readonly step: 'adding' }
  /** A device now; the hub has not read it for the first time, or not listed it. */
  | { readonly tv: FoundTv; readonly step: 'added'; readonly deviceId: number }
  /** A device for a while, and the hub still does not list it among the TVs. */
  | { readonly tv: FoundTv; readonly step: 'late'; readonly deviceId: number }
  | { readonly tv: FoundTv; readonly step: 'failed'; readonly reason: string }

export type FoundTvAdds = ReadonlyMap<string, FoundTvAdd>

export type FoundRowStep = 'offered' | 'adding' | 'late' | 'failed'

export interface FoundRow {
  readonly tv: FoundTv
  readonly step: FoundRowStep
  /** Why it was not added; only of `failed`. */
  readonly reason: string | null
}

/** An added TV has its row among the known ones: from then on it is not a found one. */
function isKnown(add: FoundTvAdd, targets: readonly CastTarget[]): boolean {
  if (add.step !== 'added' && add.step !== 'late') return false
  const target = targets.find((one) => one.deviceId === add.deviceId)
  return target !== undefined && !heldBackBy(add, target)
}

const heldBackBy = (add: FoundTvAdd, target: CastTarget): boolean =>
  add.step === 'added' && add.deviceId === target.deviceId && target.awaitingFirstReading

/** A TV just added is busy in the found group until its first reading, and not in both lists. */
export function heldBack(adds: FoundTvAdds, target: CastTarget): boolean {
  return [...adds.values()].some((add) => heldBackBy(add, target))
}

/** The devices just added whose first reading is awaited. */
export function awaitedDevices(adds: FoundTvAdds): readonly number[] {
  return [...adds.values()].flatMap((add) => (add.step === 'added' ? [add.deviceId] : []))
}

/** The TVs whose add had no answer: the hub may have added them all the same. */
export function unansweredAdds(adds: FoundTvAdds): readonly string[] {
  return [...adds.values()].flatMap((add) =>
    add.step === 'failed' && add.reason === ADD_UNANSWERED.reason ? [add.tv.id] : [],
  )
}

export function foundRows(
  found: readonly FoundTv[] | null,
  adds: FoundTvAdds,
  targets: readonly CastTarget[],
): readonly FoundRow[] {
  const listed = found ?? []
  const inFlight = [...adds.values()].filter(
    (add) => add.step !== 'failed' && !listed.some((tv) => tv.id === add.tv.id),
  )
  return [...listed, ...inFlight.map((add) => add.tv)].flatMap((tv): readonly FoundRow[] => {
    const add = adds.get(tv.id)
    if (add === undefined) return [{ tv, step: 'offered', reason: null }]
    if (isKnown(add, targets)) return []
    if (add.step === 'failed') return [{ tv, step: 'failed', reason: add.reason }]
    return [{ tv, step: add.step === 'late' ? 'late' : 'adding', reason: null }]
  })
}

export type AddFoundTvAnswer =
  | { readonly ok: true; readonly deviceId: number }
  | { readonly ok: false; readonly reason: string }

/** No readable answer: the hub may have added it all the same, and adding it again is safe. */
export const ADD_UNANSWERED = {
  ok: false,
  reason: 'unanswered',
} as const satisfies AddFoundTvAnswer

export function parseAddFoundTv(raw: unknown): AddFoundTvAnswer {
  if (!isWire(raw)) return ADD_UNANSWERED
  if (raw.ok !== true) {
    const reason = str(raw.reason)
    return reason === null ? ADD_UNANSWERED : { ok: false, reason }
  }
  const deviceId = num(raw.deviceId)
  return deviceId === null ? ADD_UNANSWERED : { ok: true, deviceId }
}

const REFUSAL_KEYS: Readonly<Record<AddFoundTvRefusal | 'unanswered', string>> = {
  unanswered: 'media.cast.found.failed',
  'not-found': 'media.cast.found.refused.notFound',
  'integration-off': 'media.cast.found.refused.integrationOff',
  'integration-unavailable': 'media.cast.found.refused.integrationUnavailable',
  'addon-unavailable': 'media.cast.found.refused.addonUnavailable',
  failed: 'media.cast.found.refused.failed',
}
const KEY_OF_REASON: ReadonlyMap<string, string> = new Map(Object.entries(REFUSAL_KEYS))

/** The sentence for a TV that was not added. */
export function addRefusalKey(reason: string): string {
  return KEY_OF_REASON.get(reason) ?? 'media.cast.found.refused.other'
}
