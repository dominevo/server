/**
 * The connections of the live protocol, for who asks the hub about them (planning#1792): the open
 * ones, read at the moment of the question, and the last that ended. In memory and bounded; it holds
 * no ticket, no credential key and no address.
 */
import {
  type ConnectionPlace,
  LIVE_SESSION_STREAMS_MAX,
  LIVE_SESSIONS_ENDED_MAX,
  type LiveHubSide,
  type LiveSessionConnection,
  type LiveSessionStream,
  type LiveSessionsAnswer,
  type LiveTestRequest,
  type LiveTestResult,
} from '@dominevo/types'
import type { MediaCarrierKind, SessionSnapshot, StreamSaid } from '../media-session/index.js'
import { withoutAddresses } from './without-addresses.js'

/** Who a connection is, as the book shows it. */
export interface BookedConnection {
  readonly connectionId: string
  readonly carrier: MediaCarrierKind
  readonly place: ConnectionPlace
  readonly soundAlone: boolean
  /** A test of the hub, not a person. */
  readonly test: boolean
  readonly userId: string
  readonly username: string | null
}

interface OpenEntry {
  readonly who: BookedConnection
  readonly openedAt: number
  readonly snapshot: () => SessionSnapshot
  /** The newest last. */
  readonly endedStreams: readonly LiveSessionStream[]
}

type Facts = Readonly<Record<string, unknown>>

const isFacts = (value: unknown): value is Facts => typeof value === 'object' && value !== null

/** A measurement, or `null` where there is none: never zero for "unknown". */
const measured = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null

const word = (value: unknown): string | null => (typeof value === 'string' ? value : null)

const factsIn = (facts: Facts, key: string): Facts => {
  const inner = facts[key]
  return isFacts(inner) ? inner : {}
}

function saidIn(facts: Facts): StreamSaid {
  const said = factsIn(facts, 'said')
  const { sound } = said
  return {
    served: word(said['served']),
    codecPath: word(said['codecPath']),
    reduced: word(said['reduced']),
    sound: typeof sound === 'boolean' ? sound : null,
    runs: measured(said['runs']) ?? 0,
  }
}

interface StreamNamed {
  readonly stream: number
  readonly deviceId: number
  readonly shows: string | null
  readonly ended: LiveSessionStream['ended']
}

function streamOf(named: StreamNamed, said: StreamSaid, facts: Facts): LiveSessionStream {
  const picture = factsIn(facts, 'picture')
  const sound = factsIn(facts, 'sound')
  return {
    ...named,
    served: said.served,
    codecPath: said.codecPath,
    reduced: said.reduced,
    codec: word(picture['codec']),
    width: measured(picture['width']),
    height: measured(picture['height']),
    sound: named.ended === null ? said.sound : null,
    runs: said.runs,
    openMs: measured(facts['openMs']),
    firstPictureMs: measured(facts['firstPictureMs']),
    pictures: measured(facts['sent']),
    leftOut: measured(facts['dropped']),
    stoodStill: measured(facts['stoodStill']),
    stoodStillLongestMs: measured(facts['stoodStillLongestMs']),
    stoodStillReason: word(facts['stoodStillReason']),
    unconfirmedMs: measured(facts['unconfirmedMs']),
    unconfirmedMaxMs: measured(facts['maxUnconfirmedMs']),
    pageBufferMs: measured(facts['pageBufferMs']),
    soundFrames: measured(sound['sent']),
    soundShed: measured(sound['shed']),
  }
}

export class SessionBook {
  private readonly open = new Map<string, OpenEntry>()
  /** The newest first. */
  private ended: readonly LiveSessionConnection[] = []

  constructor(private readonly wallNow: () => number = Date.now) {}

  /** @param snapshot the session as it is at the moment it is asked. */
  opened(who: BookedConnection, snapshot: () => SessionSnapshot): void {
    this.open.set(who.connectionId, {
      who,
      openedAt: this.wallNow(),
      snapshot,
      endedStreams: [],
    })
  }

  /** A stream of an open connection ended: the numbers of its line in the log. */
  streamEnded(connectionId: string, facts: LiveHubSide): void {
    const entry = this.open.get(connectionId)
    if (entry === undefined) return
    const { stream, deviceId, reason, detail } = facts
    const named = {
      stream,
      deviceId,
      shows: null,
      ended: { reason, detail: detail === null ? null : withoutAddresses(detail) },
    }
    const ended = streamOf(named, saidIn(facts), facts)
    const endedStreams = [...entry.endedStreams, ended].slice(-LIVE_SESSION_STREAMS_MAX)
    this.open.set(connectionId, { ...entry, endedStreams })
  }

  /** The connection is over. Its streams ended before it. */
  closed(connectionId: string, reason: string): void {
    const entry = this.open.get(connectionId)
    if (entry === undefined) return
    this.open.delete(connectionId)
    const last = { ...this.connectionOf(entry, null), endedAt: this.wallNow(), endReason: reason }
    this.ended = [last, ...this.ended].slice(0, LIVE_SESSIONS_ENDED_MAX)
  }

  answer(): LiveSessionsAnswer {
    const open = [...this.open.values()].map((entry) => this.connectionOf(entry, entry.snapshot()))
    return { served: true, observedAt: this.wallNow(), open, ended: [...this.ended] }
  }

  /** @param now `null`: it ended, and only the streams that ended before it are left. */
  private connectionOf(entry: OpenEntry, now: SessionSnapshot | null): LiveSessionConnection {
    const running = (now?.streams ?? []).map(({ stream, deviceId, shows, said, facts }) =>
      streamOf({ stream, deviceId, shows, ended: null }, said, facts),
    )
    const room = Math.max(0, LIVE_SESSION_STREAMS_MAX - running.length)
    const streams = [...running, ...entry.endedStreams.toReversed().slice(0, room)]
    return {
      ...entry.who,
      openedAt: entry.openedAt,
      endedAt: null,
      endReason: null,
      roundTripMs: now === null ? null : measured(now.roundTripMs),
      waitingBytes: now === null ? null : measured(now.waitingBytes),
      unconfirmedBytes: now === null ? null : measured(now.unconfirmedBytes),
      streams: streams.slice(0, LIVE_SESSION_STREAMS_MAX),
    }
  }
}

/** What a media plane answers about itself. */
export interface LiveProtocolDiagnostics {
  /** The open connections of this plane as they are now, and the last that ended. */
  sessions(): LiveSessionsAnswer
  /** One test against a camera, on a connection of the hub's own. One at a time. */
  test(request: LiveTestRequest): Promise<LiveTestResult>
}

/** Of a node that serves no media plane. */
export const notServed = (observedAt: number): LiveSessionsAnswer => ({
  served: false,
  observedAt,
  open: [],
  ended: [],
})
