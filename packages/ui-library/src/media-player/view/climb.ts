/**
 * "Automatic" on a hub that does not decide it itself (`features` without `auto`). The view starts
 * on the smallest quality, as the WebRTC view does, and goes once to the one that view settles on:
 * by the measured link, never on a tile. Where the WebRTC view is not adaptive (away from home),
 * nobody asks for this.
 */
import type { CamProfile } from '@dominevo/types'
import type { MediaViewSize } from '@dominevo/types/media-protocol'
import {
  createDownlinkProbe,
  measureDownlinkMbps,
  resolveProbeOrigin,
  suggestedAdaptiveTier,
} from '../../composites/adaptive-downlink'
import type { OpenedPicture, ViewStream } from './view-stream'

/** The smallest quality the hub has: it goes up by itself when there is no `low`. */
export const START_PROFILE = 'low' as const
/** Same as the hub's own rule for the WebRTC view: below this the surface is a tile. */
const TILE_MAX_PX = 240
/** Same as the WebRTC view: an answer is good for a minute, and nobody measures twice at once. */
const MEASURED_FOR_MS = 60_000

/** The hub's rule for `open.view`, in CSS px: a tile stays on the smallest quality. No size: no tile. */
export const isTile = (view: MediaViewSize | null): boolean =>
  view !== null && Math.max(view.width, view.height) < TILE_MAX_PX

const BEST_FIRST: readonly CamProfile[] = ['high', 'mid', 'low']

export type ClimbHold = 'link-unknown' | 'link-slow' | 'tile' | 'nothing-better' | 'stream-limit'

export type ClimbTarget =
  | { readonly to: CamProfile; readonly mbps: number | null }
  | { readonly to: null; readonly hold: ClimbHold; readonly mbps: number | null }

export interface ClimbInput {
  readonly picture: Pick<OpenedPicture, 'profiles' | 'served'>
  /** The longer side of the picture on the screen, in device pixels. `null`: not laid out. */
  readonly surfacePx: number | null
  /** `undefined`: it could not be measured, which is not "slow". */
  readonly mbps: number | undefined
}

export function climbTarget({ picture, surfacePx, mbps }: ClimbInput): ClimbTarget {
  const hold = (why: ClimbHold): ClimbTarget => ({ to: null, hold: why, mbps: mbps ?? null })
  /** A person came to "Automatic" from a larger picture: it goes to where it would have started. */
  const small = (why: ClimbHold): ClimbTarget =>
    picture.served !== START_PROFILE && picture.profiles.includes(START_PROFILE)
      ? { to: START_PROFILE, mbps: mbps ?? null }
      : hold(why)
  if (surfacePx !== null && surfacePx > 0 && surfacePx < TILE_MAX_PX) return small('tile')
  if (mbps === undefined) return hold('link-unknown')
  const allowed = BEST_FIRST.slice(BEST_FIRST.indexOf(suggestedAdaptiveTier(mbps)))
  if (allowed.length === 1) return small('link-slow')
  const to = allowed.find((profile) => picture.profiles.includes(profile))
  if (to === START_PROFILE) return small('nothing-better')
  return to === undefined || to === picture.served ? hold('nothing-better') : { to, mbps }
}

const probe = createDownlinkProbe({ now: () => Date.now(), ttlMs: MEASURED_FOR_MS })

/** The link to the hub in Mbit/s, measured once a minute. `undefined`: not known. */
export function measureLink(hubUrl: string, token: string | null): Promise<number | undefined> {
  const origin = resolveProbeOrigin(hubUrl, undefined)
  if (origin === null) return Promise.resolve(undefined)
  const headers = new Headers(token === null ? [] : [['authorization', `Bearer ${token}`]])
  return probe.measured(origin, () =>
    measureDownlinkMbps(origin, {
      fetchImpl: (url, init) => fetch(url, { ...init, headers }),
      now: () => performance.now(),
    }),
  )
}

/** How the one climb of a view went, for the log. */
export interface ClimbReport {
  /** From the start of the view. */
  readonly atMs: number
  readonly to: CamProfile | null
  /** `down`: from a larger picture to the smallest, where "Automatic" stays then. */
  readonly outcome: 'up' | 'down' | 'held' | 'did-not-start' | 'stalled'
  /** Why it was held, or did not start. */
  readonly detail: string | null
  readonly mbps: number | null
  /** From the `open` to its first picture on the screen. */
  readonly tookMs: number | null
  /** `converted`: for a moment the hub converted the camera twice, if it did before. */
  readonly codecPath: string | null
}

interface ClimbEnd {
  readonly outcome: ClimbReport['outcome']
  readonly detail: string | null
  readonly mbps: number | null
  /** The stream that was, or was to be, the larger one. */
  readonly stream: Pick<ViewStream, 'profile' | 'picture'> | null
  readonly askedAt: number
  readonly now: number
}

/** @param since from the start of the view to that moment. */
export function climbReport(end: ClimbEnd, since: (at: number) => number): ClimbReport {
  const { outcome, detail, mbps, stream, askedAt, now } = end
  const to = stream?.profile ?? null
  const isDone = stream !== null && (outcome === 'up' || outcome === 'down')
  return {
    atMs: since(outcome === 'stalled' ? now : askedAt),
    to: to === 'auto' ? null : to,
    outcome,
    detail,
    mbps,
    tookMs: isDone ? Math.round(now - askedAt) : null,
    codecPath: stream?.picture?.codecPath ?? null,
  }
}
