/**
 * media-cast — the pure part of "Play on a TV": what the hub's `media-cast` capability said, read
 * defensively, and what the app shows for it. A TV is free, busy, unreachable, or cannot play this
 * file; a question the hub has not answered is never "no TV"; every refusal has its own sentence.
 */
import type { CastSession, CastTarget } from '@dominevo/types'

export type { CastSession, CastTarget }

/** The reasons `start` can refuse with besides the file ones (`CAST_REFUSALS`). */
export const CAST_START_REFUSALS = [
  'no-lan-origin',
  'busy',
  'not-found',
  'receiver-unavailable',
] as const

type Wire = Readonly<Record<string, unknown>>
const isWire = (raw: unknown): raw is Wire => typeof raw === 'object' && raw !== null
const str = (raw: unknown): string | null => (typeof raw === 'string' ? raw : null)
const num = (raw: unknown): number | null =>
  typeof raw === 'number' && Number.isFinite(raw) ? raw : null

const TARGET_STATES: ReadonlySet<string> = new Set([
  'off',
  'on',
  'idle',
  'playing',
  'paused',
  'buffering',
  'standby',
  'unknown',
])
const isTargetState = (raw: unknown): raw is CastTarget['state'] =>
  typeof raw === 'string' && TARGET_STATES.has(raw)

const SESSION_STATES: ReadonlySet<string> = new Set([
  'loading',
  'playing',
  'paused',
  'buffering',
  'ended',
])
const isSessionState = (raw: unknown): raw is CastSession['state'] =>
  typeof raw === 'string' && SESSION_STATES.has(raw)

const END_REASONS: ReadonlySet<string> = new Set([
  'stopped',
  'finished',
  'taken-over',
  'receiver-gone',
  'link-expired',
  'load-failed',
])
const isEndReason = (raw: unknown): raw is NonNullable<CastSession['endedReason']> =>
  typeof raw === 'string' && END_REASONS.has(raw)

function parseTarget(raw: unknown): CastTarget | null {
  if (!isWire(raw)) return null
  const deviceId = num(raw.deviceId)
  const name = str(raw.name)
  if (deviceId === null || name === null || !isTargetState(raw.state)) return null
  return {
    deviceId,
    name,
    state: raw.state,
    awaitingFirstReading: raw.awaitingFirstReading === true,
    busy: raw.busy === true,
    sessionId: str(raw.sessionId),
  }
}

/** The TVs the hub listed; `null` when the hub has no such service (it answered nothing). */
export function parseCastTargets(raw: unknown): readonly CastTarget[] | null {
  if (!Array.isArray(raw)) return null
  return raw.map(parseTarget).filter((target): target is CastTarget => target !== null)
}

export function parseCastSession(raw: unknown): CastSession | null {
  if (!isWire(raw)) return null
  const sessionId = str(raw.sessionId)
  const itemId = str(raw.itemId)
  const deviceId = num(raw.deviceId)
  const startedAt = num(raw.startedAt)
  if (sessionId === null || itemId === null || deviceId === null || startedAt === null) return null
  if (!isSessionState(raw.state)) return null
  return {
    sessionId,
    itemId,
    deviceId,
    userId: str(raw.userId) ?? '',
    state: raw.state,
    positionMs: num(raw.positionMs),
    durationMs: num(raw.durationMs),
    startedAt,
    endedReason: isEndReason(raw.endedReason) ? raw.endedReason : null,
  }
}

export function parseCastSessions(raw: unknown): readonly CastSession[] | null {
  if (!Array.isArray(raw)) return null
  return raw.map(parseCastSession).filter((s): s is CastSession => s !== null)
}

export type CastStart =
  | { readonly ok: true; readonly session: CastSession }
  | { readonly ok: false; readonly reason: string }

/** `start` got no readable answer. A code, never shown: `castRefusalKey` gives the sentence. */
export const CAST_UNANSWERED: CastStart = { ok: false, reason: 'unanswered' }

/** The answer of `start`; no readable answer is {@link CAST_UNANSWERED}. */
export function parseCastStart(raw: unknown): CastStart {
  if (!isWire(raw)) return CAST_UNANSWERED
  if (raw.ok === true) {
    const session = parseCastSession(raw.session)
    return session === null ? CAST_UNANSWERED : { ok: true, session }
  }
  return { ok: false, reason: str(raw.reason) ?? 'unanswered' }
}

/** Where the TV was when it stopped, to continue from; `null` when the hub did not say. */
export function parseCastStop(raw: unknown): number | null {
  if (!isWire(raw) || raw.ok !== true) return null
  return num(raw.positionMs)
}

/** `reading`: the hub has not read it for the first time yet, which is not "not reachable". */
export type CastTargetStatus = 'free' | 'busy' | 'reading' | 'unreachable' | 'cannot'

/**
 * What a TV's row says. `refused` holds the TVs that already refused THIS file, by device, with
 * the reason: the hub only says so when a playback is asked for.
 */
export function targetStatus(
  target: CastTarget,
  refused: ReadonlyMap<number, string>,
): CastTargetStatus {
  if (refused.has(target.deviceId)) return 'cannot'
  if (target.awaitingFirstReading) return 'reading'
  if (target.state === 'unknown' || target.state === 'off') return 'unreachable'
  // A TV in the middle of something is busy whoever started it (another app, another person).
  return target.busy || IN_USE_STATES.has(target.state) ? 'busy' : 'free'
}

const IN_USE_STATES: ReadonlySet<CastTarget['state']> = new Set(['playing', 'paused', 'buffering'])

/** The part of a query result the view reads. */
export interface CastTargetsQuery {
  readonly isPending: boolean
  readonly isError: boolean
  readonly data: readonly CastTarget[] | null | undefined
}

export type CastTargetsView =
  | { readonly kind: 'pending' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'absent' }
  | { readonly kind: 'none' }
  | { readonly kind: 'list'; readonly targets: readonly CastTarget[] }

/** Still asking, could not ask, no such service, none found, or the list: five different things. */
export function castTargetsView(query: CastTargetsQuery): CastTargetsView {
  if (query.isError) return { kind: 'unknown' }
  if (query.isPending || query.data === undefined) return { kind: 'pending' }
  if (query.data === null) return { kind: 'absent' }
  return query.data.length === 0 ? { kind: 'none' } : { kind: 'list', targets: query.data }
}

/** "Play on" is offered unless the hub ANSWERED that it has no such service. */
export function castOffered(view: CastTargetsView): boolean {
  return view.kind !== 'absent'
}

const REFUSAL_KEYS: Readonly<Record<string, string>> = {
  'unknown-probe': 'media.cast.refused.unknownProbe',
  container: 'media.cast.refused.container',
  'video-codec': 'media.cast.refused.videoCodec',
  'audio-codec': 'media.cast.refused.audioCodec',
  resolution: 'media.cast.refused.resolution',
  'audio-track': 'media.cast.refused.audioTrack',
  'no-lan-origin': 'media.cast.refused.noLanOrigin',
  busy: 'media.cast.refused.busy',
  'not-found': 'media.cast.refused.notFound',
  'receiver-unavailable': 'media.cast.refused.receiverUnavailable',
}

/** The sentence for a refused start. */
export function castRefusalKey(reason: string): string {
  return REFUSAL_KEYS[reason] ?? 'media.cast.refused.other'
}

/** Refusals that are about the file: that TV cannot play it, whoever asks. */
const FILE_REFUSALS: ReadonlySet<string> = new Set([
  'unknown-probe',
  'container',
  'video-codec',
  'audio-codec',
  'resolution',
  'audio-track',
])
export function isFileRefusal(reason: string): boolean {
  return FILE_REFUSALS.has(reason)
}

const END_KEYS: Readonly<Record<NonNullable<CastSession['endedReason']>, string>> = {
  stopped: 'media.cast.ended.stopped',
  finished: 'media.cast.ended.finished',
  'taken-over': 'media.cast.ended.takenOver',
  'receiver-gone': 'media.cast.ended.receiverGone',
  'link-expired': 'media.cast.ended.linkExpired',
  'load-failed': 'media.cast.ended.loadFailed',
}

/** The sentence for how a playback ended. */
export function castEndKey(reason: CastSession['endedReason']): string {
  return reason === null ? 'media.cast.ended.stopped' : END_KEYS[reason]
}

/** Who is signed in, from the hub's answer about the caller; `null` when it did not say. */
export function parseUserId(raw: unknown): string | null {
  if (!isWire(raw)) return null
  const id = str(raw.id)
  return id === null || id === '' ? null : id
}

/**
 * The newest playback of THIS person that has not ended, or `null`. The hub lists an administrator
 * everyone's playbacks, so each is matched on its owner; while who is signed in is not known
 * (`userId === null`), nothing is taken for mine.
 */
export function activeSession(
  sessions: readonly CastSession[] | null | undefined,
  userId: string | null,
): CastSession | null {
  if (userId === null || userId === '') return null
  let newest: CastSession | null = null
  for (const s of sessions ?? []) {
    if (s.state === 'ended' || s.userId !== userId) continue
    if (newest === null || s.startedAt > newest.startedAt) newest = s
  }
  return newest
}

/** This person's live playback on that TV, or `null` (free, someone else's, or not known). */
export function ownSessionOn(
  target: CastTarget,
  sessions: readonly CastSession[] | null | undefined,
  userId: string | null,
): CastSession | null {
  if (userId === null || userId === '') return null
  return (
    (sessions ?? []).find(
      (s) => s.deviceId === target.deviceId && s.state !== 'ended' && s.userId === userId,
    ) ?? null
  )
}

/** "Playing on <TV>" or "Paused on <TV>": what the bar, the banner on the title's page and the remote say about a playback that has not ended. */
export function castWhereKey(session: CastSession): string {
  return session.state === 'paused' ? 'media.cast.pausedOn' : 'media.cast.playingOn'
}

/** What the remote offers for a session. */
export interface CastRemoteView {
  /** What the big button does; `null` once the playback ended. */
  readonly toggle: 'play' | 'pause' | null
  readonly canSeek: boolean
  /** The TV is loading or buffering. */
  readonly waiting: boolean
  readonly ended: boolean
  /**
   * "Continue here" has a second to continue at. Not once the title played to its end: it would
   * open on the last second of something already watched.
   */
  readonly canContinueHere: boolean
}

export function remoteView(session: CastSession): CastRemoteView {
  if (session.state === 'ended')
    return {
      toggle: null,
      canSeek: false,
      waiting: false,
      ended: true,
      canContinueHere: session.endedReason !== 'finished',
    }
  const waiting = session.state === 'loading' || session.state === 'buffering'
  return {
    toggle: session.state === 'paused' ? 'play' : 'pause',
    canSeek: session.positionMs !== null && session.durationMs !== null && session.durationMs > 0,
    waiting,
    ended: false,
    canContinueHere: true,
  }
}
