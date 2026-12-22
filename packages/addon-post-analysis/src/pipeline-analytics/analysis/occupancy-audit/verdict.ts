/**
 * A verdict per flip, from facts only. Every verdict lists the evidence it
 * stands on and what was not available; a flip with no evidence either way is
 * `undetermined`, never a guess. The verdict names what the facts say: it does
 * not say what to change.
 */
import type { OccupancyFlipVerdictKind } from '@dominevo/types'
import type { OccupancyFlip } from './edges.js'

/** One registry event as the parked-registry ledger carries it (D1210). */
export type RegistryEventKind =
  | 'promoted'
  | 'retired'
  | 'departure-strikes'
  | 'strike-armed'
  | 'confirmation-look'
  | 'promotion-absorbed'

export interface RegistryEvent {
  readonly kind: RegistryEventKind
  readonly atMs: number
  readonly entryId: string | null
  readonly className: string | null
  /** Retirement: the recorded cause and the facts behind it. */
  readonly cause: string | null
  readonly reason: string | null
  readonly absentReads: number | null
  readonly strikeAgeMs: number | null
  readonly parkedForMs: number | null
  /** What armed a strike, when the line says so (debug lines only). */
  readonly armedBy: string | null
  /** A confirmation look: answered, refused, or not-answered; the line's own words. */
  readonly look: string | null
  readonly message: string
}

export type FlipVerdictKind = OccupancyFlipVerdictKind

export interface ZoneTrack {
  readonly trackId: string
  readonly className: string
  readonly firstSeen: number
  readonly lastSeen: number
}

export interface FlipVerdict {
  readonly verdict: FlipVerdictKind
  readonly evidence: readonly string[]
  /** What would have settled it and was not reachable. */
  readonly missing: readonly string[]
}

export interface VerdictInput {
  readonly flip: OccupancyFlip
  readonly className: string | null
  readonly registry: readonly RegistryEvent[]
  /** `false`: the registry ledger could not be read, or the window predates it or was cut, so absence of an event proves nothing. */
  readonly registryRead: boolean
  /** `false`: the zone's tracks could not be read, so the absence of an occluder proves nothing. */
  readonly tracksRead: boolean
  readonly tracks: readonly ZoneTrack[]
  /** The next flip of the same zone, when there is one. */
  readonly nextFlipAtMs: number | null
}

const RETIRE_LOOKBACK_MS = 180_000
const RETIRE_AFTER_MS = 30_000
const PROMOTE_LOOKBACK_MS = 300_000
const OCCLUDER_BEFORE_MS = 90_000
const OCCLUDER_AFTER_MS = 10_000
const SHORT_TRACK_MS = 60_000
const STABLE_FREE_MS = 15 * 60_000

const seconds = (ms: number): string => `${Math.round(ms / 1000)} s`
const classMatches = (event: RegistryEvent, className: string | null): boolean =>
  className === null || event.className === null || event.className === className

export function judgeFlip(i: VerdictInput): FlipVerdict {
  const at = i.flip.atMs
  const missing: string[] = []
  if (i.flip.source === 'series')
    missing.push('exact edge time (a bucket of 5 minutes only: no rule listens to this edge)')
  if (!i.tracksRead) missing.push('tracks of the zone (not read, or cut at the read cap)')
  if (!i.registryRead)
    missing.push(
      'registry events for the window (the ledger is unreadable, began after the window start, or was cut)',
    )
  if (!i.registry.some((e) => e.kind === 'strike-armed')) {
    missing.push(
      'what armed a departure strike (no strike-armed event recorded near the edge; one is written per entry per minute at most)',
    )
  }
  if (!i.registry.some((e) => e.kind === 'confirmation-look')) {
    missing.push(
      'whether a departure confirmation look was asked, answered or refused (no confirmation-look event recorded)',
    )
  }
  const sameClass = i.tracks.filter((t) => i.className === null || t.className === i.className)
  const occluders = i.tracks.filter(
    (t) =>
      (i.className === null || t.className !== i.className) &&
      t.firstSeen <= at + OCCLUDER_AFTER_MS &&
      t.lastSeen >= at - OCCLUDER_BEFORE_MS,
  )
  const shortTracks = sameClass.filter(
    (t) =>
      t.lastSeen - t.firstSeen < SHORT_TRACK_MS &&
      t.firstSeen <= at + OCCLUDER_AFTER_MS &&
      t.lastSeen >= at - OCCLUDER_BEFORE_MS,
  )
  const occluderText = (): string =>
    `${occluders.length} track(s) of another class overlapped the zone around the edge (${[...new Set(occluders.map((t) => t.className))].join(', ')})`

  if (i.flip.edge === 'free' || i.flip.edge === 'flicker') {
    const retired = i.registry.filter(
      (e) =>
        e.kind === 'retired' &&
        classMatches(e, i.className) &&
        e.atMs >= at - RETIRE_LOOKBACK_MS &&
        e.atMs <= at + RETIRE_AFTER_MS,
    )
    const last = retired.at(-1)
    if (last !== undefined) {
      const facts = `registry entry ${last.entryId ?? '?'} retired, cause ${last.cause ?? 'unrecorded'}${last.reason === null ? '' : `, reason ${last.reason}`}${last.absentReads === null ? '' : `, ${last.absentReads} absent reads`}${last.strikeAgeMs === null ? '' : `, strike age ${last.strikeAgeMs} ms`}${last.parkedForMs === null ? '' : `, parked for ${seconds(last.parkedForMs)}`}, ${seconds(Math.abs(at - last.atMs))} ${last.atMs <= at ? 'before' : 'after'} the edge`
      if (occluders.length > 0 && /absence/i.test(last.cause ?? '')) {
        return { verdict: 'occlusion', evidence: [facts, occluderText()], missing }
      }
      if (/ttl|unconfirmed|expir/i.test(last.cause ?? '')) {
        return {
          verdict: 'registry-churn',
          evidence: [facts, 'retired by timeout, no departure recorded'],
          missing,
        }
      }
      const returned = i.nextFlipAtMs !== null && i.nextFlipAtMs - at < STABLE_FREE_MS
      return {
        verdict: returned ? 'registry-churn' : 'likely-real',
        evidence: [
          facts,
          returned
            ? `the zone was announced occupied again after ${seconds((i.nextFlipAtMs ?? at) - at)}`
            : i.nextFlipAtMs === null
              ? 'the zone stayed free to the end of the window'
              : `the zone stayed free for ${seconds(i.nextFlipAtMs - at)}`,
          !i.tracksRead
            ? 'the zone tracks were not read: an occluder cannot be ruled out'
            : occluders.length === 0
              ? 'no other-class track overlapped the zone'
              : occluderText(),
        ],
        missing,
      }
    }
    if (shortTracks.length > 0) {
      return {
        verdict: 'short-track',
        evidence: [
          `${shortTracks.length} same-class track(s) under ${seconds(SHORT_TRACK_MS)} overlapped the zone at the edge: ${shortTracks.map((t) => t.trackId).join(', ')}`,
        ],
        missing,
      }
    }
    if (occluders.length > 0) {
      return {
        verdict: 'undetermined',
        evidence: [occluderText(), 'no registry retirement was read near the edge'],
        missing,
      }
    }
    return {
      verdict: 'undetermined',
      evidence: ['no registry retirement, short track or occluder found near the edge'],
      missing,
    }
  }

  const promoted = i.registry.filter(
    (e) =>
      e.kind === 'promoted' &&
      classMatches(e, i.className) &&
      e.atMs >= at - PROMOTE_LOOKBACK_MS &&
      e.atMs <= at + RETIRE_AFTER_MS,
  )
  const lastPromotion = promoted.at(-1)
  if (lastPromotion !== undefined) {
    return {
      verdict: 'registry-promotion',
      evidence: [
        `registry entry ${lastPromotion.entryId ?? '?'} was promoted ${seconds(Math.abs(at - lastPromotion.atMs))} ${lastPromotion.atMs <= at ? 'before' : 'after'} the edge`,
      ],
      missing,
    }
  }
  if (shortTracks.length > 0) {
    return {
      verdict: 'short-track',
      evidence: [
        `${shortTracks.length} same-class track(s) under ${seconds(SHORT_TRACK_MS)} overlapped the zone at the edge: ${shortTracks.map((t) => t.trackId).join(', ')}`,
      ],
      missing,
    }
  }
  return {
    verdict: 'undetermined',
    evidence: ['no promotion or short track found near the edge'],
    missing,
  }
}
