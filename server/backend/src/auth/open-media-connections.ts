/**
 * The open sockets that serve many cameras (planning#1368).
 *
 * Such a socket is admitted for a person, not for a camera: the hub writes the cameras they may watch
 * on the upgrade, and the plane judges every request against them. This registry computes that stamp,
 * and judges every open connection again at the interval of the open media sessions
 * (`open-media-review.ts`). One whose person lost a camera, signed out, or whose credential expired is
 * ended with that reason; the client connects again and gets the reach of now. One whose person gained
 * cameras is ended the same way, once two reviews in a row found the same new ones: cameras added
 * together cost one new connection. A review acts only on a complete read, and
 * {@link UNJUDGED_REVIEWS_MAX} in a row without one end the connection.
 */
import { randomUUID } from 'node:crypto'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import {
  CONNECTION_ID_HEADER,
  CONNECTION_PLACE_HEADER,
  type ConnectionPlace,
  encodeMediaReach,
  encodeMediaValues,
  hasPlace,
  type HubConnectionEnd,
  MEDIA_REACH_HEADER,
  MEDIA_REACH_KINDS,
  MEDIA_VALUE_QUESTIONS,
  MEDIA_VALUES_HEADER,
  type MediaValuesReach,
  type MediaReach,
  type MediaReachKind,
} from '@dominevo/types'
import { LIVE_MEDIA_PROBE, mediaAccessOf, TALK_PROBE } from '../api/trpc/device-access.js'
import type { Principal } from './credential-verifier.js'
import type { LiveViewGrants } from './live-view-grants.js'
import { mediaValuesOf } from './media-values-reach.js'
import { isAccountLink, type PrincipalJudge } from './principal-now.js'
import type { SessionConnections } from './session-connections.js'

/** A client that does not close by itself after it was told why loses its socket after this. */
export const CONNECTION_END_GRACE_MS = 5_000

/** So many reviews in a row without a complete read end the connection. */
export const UNJUDGED_REVIEWS_MAX = 10

/** Connections held here at once: the highest a hub can be set to serve. */
export const FOLLOWED_MAX = { perPerson: 64, total: 512 } as const

const REACH_PROBE = {
  live: LIVE_MEDIA_PROBE,
  recordings: 'recording.getPlayback',
  clips: 'videoclips.getClipPlayback',
  talk: TALK_PROBE,
} as const satisfies Record<MediaReachKind, string>

export interface ConnectionLogger {
  info(message: string, options?: { meta?: Record<string, unknown> }): void
  warn(message: string, options?: { meta?: Record<string, unknown> }): void
}

export interface OpenMediaConnectionsDeps {
  readonly principalsNow: () => Promise<PrincipalJudge | null>
  /** Every device the hub knows. */
  readonly fleet: () => readonly { readonly id: number }[]
  readonly lookup: DeviceScopeLookup
  readonly sessions: Pick<SessionConnections, 'trackSocket'>
  /** The live grants (D1336): a connection of one ends with it, without waiting for a review. */
  readonly liveViewGrants?: Pick<LiveViewGrants, 'hold'>
  readonly logger: ConnectionLogger
}

export type Admission =
  | {
      readonly ok: true
      readonly connectionId: string
      readonly principal: Principal
      readonly reach: MediaReach
      /** The reach as the header carries it. */
      readonly stamp: string
      /** The cameras whose values they may read on a live stream (D1354), and that as a header. */
      readonly values: MediaValuesReach
      readonly valuesStamp: string
    }
  | { readonly ok: false; readonly status: 401 | 403 | 429 | 503; readonly reason: string }

const placeOf = (principal: Principal): ConnectionPlace =>
  principal.liveViewTokenId === undefined ? 'app' : 'live-view'

/** What the hub writes on the request of an admitted connection, beside who is calling. */
export const connectionHeadersOf = ({
  connectionId,
  stamp,
  valuesStamp,
  principal,
}: Extract<Admission, { ok: true }>): Readonly<Record<string, string>> => ({
  [CONNECTION_ID_HEADER]: connectionId,
  [MEDIA_REACH_HEADER]: stamp,
  [MEDIA_VALUES_HEADER]: valuesStamp,
  [CONNECTION_PLACE_HEADER]: placeOf(principal),
})

const FULL: Admission = { ok: false, status: 429, reason: 'too many media connections' }

export interface FollowedConnection {
  readonly admission: Extract<Admission, { ok: true }>
  readonly addonId: string
  readonly socket: { destroy(): unknown; once(event: 'close', listener: () => void): unknown }
  /** Asks the plane to end it, so the client reads why; `false` when the plane does not know it. */
  readonly end: (reason: HubConnectionEnd) => Promise<boolean>
}

interface Followed extends FollowedConnection {
  ending: boolean
  /** Reviews since the last complete answer about it. */
  unjudged: number
  /** The reach the last review found with cameras this connection does not have, else `null`. */
  widerReach: string | null
}

interface Verdict {
  readonly end: HubConnectionEnd | null
  readonly widerReach: string | null
}

export class OpenMediaConnections {
  private readonly open = new Set<Followed>()

  constructor(private readonly deps: OpenMediaConnectionsDeps) {}

  get size(): number {
    return this.open.size
  }

  private reachOf(principal: Principal): MediaReach {
    const { fleet, lookup } = this.deps
    const cameras = fleet()
      .map((device) => device.id)
      .filter((id) => lookup.getType(id) === 'camera')
    const list = (kind: MediaReachKind): ReadonlySet<number> =>
      new Set(
        cameras.filter((deviceId) =>
          mediaAccessOf(principal, { deviceId }, lookup, REACH_PROBE[kind]),
        ),
      )
    return {
      live: list('live'),
      recordings: list('recordings'),
      clips: list('clips'),
      talk: list('talk'),
    }
  }

  /** What a verified principal may watch as things are now, under the id of the connection to come. */
  async admit(verified: Principal): Promise<Admission> {
    // No review judges it, so it is not admitted.
    if (isAccountLink(verified)) return { ok: false, status: 403, reason: 'an account link' }
    if (this.isFull(verified)) return FULL
    const judge = await this.deps.principalsNow()
    const now = judge === null ? null : await judge(verified)
    if (now === null || now.kind === 'unreadable' || this.deps.fleet().length === 0) {
      return { ok: false, status: 503, reason: 'the directory or the device list is not readable' }
    }
    if (now.kind === 'gone') return { ok: false, status: 401, reason: now.reason }
    const reach = this.reachOf(now.principal)
    const stamp = encodeMediaReach(reach)
    const values = mediaValuesOf(now.principal, reach.live, this.deps.lookup)
    const valuesStamp = encodeMediaValues(values)
    if (stamp === null || valuesStamp === null) {
      return { ok: false, status: 403, reason: 'the reach is too long to stamp' }
    }
    const connectionId = randomUUID()
    return { ok: true, connectionId, principal: now.principal, reach, stamp, values, valuesStamp }
  }

  private isFull(principal: Principal): boolean {
    if (this.open.size >= FOLLOWED_MAX.total) return true
    const own = [...this.open]
      .map((other) => other.admission.principal)
      .filter((other) => other.subjectId === principal.subjectId)
      .map(placeOf)
    return !hasPlace(own, placeOf(principal), FOLLOWED_MAX.perPerson)
  }

  /**
   * From now on this connection is judged again, and ended with its login session. Answers how to drop
   * one that the plane did not take, or `null` when there is no place: others were admitted meanwhile.
   */
  follow(connection: FollowedConnection): (() => void) | null {
    const { principal } = connection.admission
    if (this.isFull(principal)) return null
    const followed: Followed = { ...connection, ending: false, unjudged: 0, widerReach: null }
    this.open.add(followed)
    const untrack = this.deps.sessions.trackSocket(
      { close: () => void this.end(followed, 'signed-out') },
      { userId: principal.subjectId, sessionId: principal.sessionId },
    )
    const cancelExpiry = this.endAtExpiry(followed)
    const releaseGrant = this.endWithGrant(followed)
    const drop = (): void => {
      releaseGrant()
      cancelExpiry()
      this.open.delete(followed)
      untrack()
    }
    connection.socket.once('close', drop)
    return drop
  }

  /** A live view lasts as long as its token, to the second: the next review would be too late. */
  private endAtExpiry(followed: Followed): () => void {
    const at = followed.admission.principal.liveViewExpiresAt
    if (at === undefined) return () => {}
    const left = Math.max(0, at * 1000 - Date.now())
    const timer = setTimeout(() => void this.end(followed, 'credential-expired'), left)
    timer.unref()
    return () => clearTimeout(timer)
  }

  private endWithGrant(followed: Followed): () => void {
    const { connectionId, principal } = followed.admission
    const ref = principal.liveViewGrantRef
    if (ref === undefined || this.deps.liveViewGrants === undefined) return () => {}
    return this.deps.liveViewGrants.hold(ref, connectionId, () =>
      this.end(followed, 'credential-expired'),
    )
  }

  /** Judge every open connection once; answers how many were ended. */
  async review(): Promise<number> {
    if (this.open.size === 0) return 0
    // Counted before the read, so one that never answers counts too: the next review finds it here.
    for (const connection of this.open) connection.unjudged += 1
    const late = await this.endUnjudged([...this.open], UNJUDGED_REVIEWS_MAX + 1)
    return late + (await this.judgeOpen())
  }

  private async judgeOpen(): Promise<number> {
    const judge = await this.deps.principalsNow()
    const devices = this.deps.fleet()
    if (judge === null || devices.length === 0) {
      this.deps.logger.warn('Open media connections could not be judged again', {
        meta: { connections: this.open.size },
      })
      return this.endUnjudged([...this.open])
    }
    const fleet = new Set(devices.map((device) => device.id))
    const ended = await Promise.all(
      [...this.open].map(async (connection) => {
        const verdict = await this.verdict(connection, judge, fleet)
        if (verdict === 'unreadable') return this.endUnjudged([connection])
        const settled = verdict.widerReach !== null && verdict.widerReach === connection.widerReach
        connection.unjudged = 0
        connection.widerReach = verdict.widerReach
        const reason = verdict.end ?? (settled ? 'access-changed' : null)
        if (reason === null) return 0
        await this.end(connection, reason)
        return 1
      }),
    )
    return ended.reduce((sum, count) => sum + count, 0)
  }

  /** Ends the ones that had no complete answer for so many reviews; answers how many. */
  private async endUnjudged(
    connections: readonly Followed[],
    reviews = UNJUDGED_REVIEWS_MAX,
  ): Promise<number> {
    const late = connections.filter((other) => !other.ending && other.unjudged >= reviews)
    await Promise.all(late.map((connection) => this.end(connection, 'access-changed')))
    return late.length
  }

  private async verdict(
    connection: Followed,
    judge: PrincipalJudge,
    fleet: ReadonlySet<number>,
  ): Promise<Verdict | 'unreadable'> {
    const { principal, reach, values } = connection.admission
    const now = await judge(principal)
    if (now.kind === 'unreadable') return 'unreadable'
    if (now.kind === 'gone') return { end: now.reason, widerReach: null }
    const reachNow = this.reachOf(now.principal)
    // A device the hub no longer has is no loss of a grant.
    const lost = MEDIA_REACH_KINDS.some((kind) =>
      [...reach[kind]].some((id) => fleet.has(id) && !reachNow[kind].has(id)),
    )
    if (lost) return { end: 'access-changed', widerReach: null }
    // The values of a camera end like its picture: the stream that shows them is not judged apart.
    const valuesNow = mediaValuesOf(now.principal, reachNow.live, this.deps.lookup)
    const lostValues = MEDIA_VALUE_QUESTIONS.some((name) =>
      [...values[name]].some((id) => fleet.has(id) && !valuesNow[name].has(id)),
    )
    if (lostValues) return { end: 'access-changed', widerReach: null }
    const gained =
      MEDIA_REACH_KINDS.some((kind) => [...reachNow[kind]].some((id) => !reach[kind].has(id))) ||
      MEDIA_VALUE_QUESTIONS.some((name) => [...valuesNow[name]].some((id) => !values[name].has(id)))
    if (!gained) return { end: null, widerReach: null }
    // A reach too long to stamp would not be admitted again, so the connection stays as it is.
    const [wider, widerValues] = [encodeMediaReach(reachNow), encodeMediaValues(valuesNow)]
    const widerReach = wider === null || widerValues === null ? null : `${wider}|${widerValues}`
    return { end: null, widerReach }
  }

  private async end(connection: Followed, reason: HubConnectionEnd): Promise<void> {
    if (connection.ending) return
    connection.ending = true
    const { connectionId, principal } = connection.admission
    const told = await connection.end(reason).catch(() => false)
    this.deps.logger.info('Media connection ended by the hub', {
      meta: {
        reason,
        told,
        connectionId,
        userId: principal.subjectId,
        addonId: connection.addonId,
      },
    })
    if (!told) {
      connection.socket.destroy()
      return
    }
    setTimeout(() => connection.socket.destroy(), CONNECTION_END_GRACE_MS).unref()
  }
}
