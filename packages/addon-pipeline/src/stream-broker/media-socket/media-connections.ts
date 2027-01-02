import { randomBytes } from 'node:crypto'
import {
  type ConnectionPlace,
  type HubConnectionEnd,
  hasPlace,
  type IScopedLogger,
  type LiveHubSide,
  type LiveProtocolDefault,
  type LiveSessionsAnswer,
  type MediaByeReason,
  type MediaReach,
  type MediaValuesReach,
} from '@dominevo/types'
import { SessionBook } from '../media-diagnostics/session-book.js'
import { testOpener } from '../media-diagnostics/test-opener.js'
import {
  type ClipViewer,
  type LiveOpener,
  type MediaCarrier,
  type MediaCarrierEvents,
  MediaSession,
  type MediaSessionDeps,
  NotRewrittenLog,
  type RecordedViewer,
  type StreamGate,
  type StreamValueSources,
  type TalkDesk,
} from '../media-session/index.js'
import { type SessionClock, systemClock } from '../media-session/session-clock.js'
import {
  type MediaSocketSettings,
  SOCKET_MESSAGES_AT_ONCE,
  SOCKET_MESSAGES_PER_SECOND,
} from './limits.js'
import { CameraPlaces, createReachGate } from './reach-gate.js'

/** Who opened a connection, as the hub wrote it. */
export interface MediaConnectionCaller {
  readonly connectionId: string
  readonly userId: string
  /** The hub's key of the login it was opened with; `null` when the hub gave none. Never logged. */
  readonly credentialKey: string | null
  readonly username: string | null
  readonly reach: MediaReach
  /** The cameras whose values this caller may read, as the hub stamped them. Absent or `null`: none. */
  readonly values?: MediaValuesReach | null
  /** Their app, or the live view of a notification. */
  readonly place: ConnectionPlace
  /**
   * The page made it for sound alone, beside one with its pictures. It is counted apart, so that it
   * never takes the place of a connection with pictures, and it opens no pictures.
   */
  readonly soundAlone?: boolean
}

export interface MediaConnectionsDeps {
  readonly settings: () => MediaSocketSettings
  /** The hub's word on the live protocol, which `welcome` repeats. */
  readonly liveProtocolDefault: () => LiveProtocolDefault
  readonly logger: IScopedLogger
  /** The opener of one connection: it names who is asking. */
  readonly openerFor: (caller: MediaConnectionCaller) => LiveOpener
  /** The recordings, for one connection. Absent: this host reads none. */
  readonly recordedFor?: (caller: MediaConnectionCaller) => RecordedViewer
  /** The clips that providers keep, for one connection. Absent: none can be reached. */
  readonly clipsFor?: (caller: MediaConnectionCaller) => ClipViewer
  /** The talk sessions of who is asking. Absent: nobody talks here. */
  readonly talkFor?: (caller: MediaConnectionCaller) => TalkDesk | undefined
  /** The values of cameras, one feed for every connection. Absent: none are placed on a stream. */
  readonly values?: StreamValueSources
  /** The time of every session here. Absent: the system's. */
  readonly clock?: SessionClock
}

export type NoPlace = 'person' | 'hub'

const isForSound = ({ caller }: Connection): boolean => caller.soundAlone === true

const STOPPED = ['hub-stopping', 'the hub stops'] as const

interface Watched {
  readonly userId: string
  readonly camera: number
}

interface Connection {
  readonly caller: MediaConnectionCaller
  /** `null` until the handshake is done. */
  session: MediaSession | null
  carrier: MediaCarrier | null
}

/** So many messages at once, then so many a second. */
class MessageBudget {
  private left = SOCKET_MESSAGES_AT_ONCE
  private at = performance.now()

  take(): boolean {
    const now = performance.now()
    const earned = ((now - this.at) / 1000) * SOCKET_MESSAGES_PER_SECOND
    this.left = Math.min(SOCKET_MESSAGES_AT_ONCE, this.left + earned)
    this.at = now
    if (this.left < 1) return false
    this.left -= 1
    return true
  }
}

/** A ticket of a test that nobody spent is void after this long, and the next test may be asked for. */
export const TEST_TICKET_TTL_MS = 30_000

/** What a test is run against. */
export interface TestAsked {
  readonly camera: number
  /** Told of the test's stream when it ended. */
  readonly onStreamEnded: (facts: LiveHubSide) => void
}

/** One connection of a test, for the page of the test: what it says, and its end. */
export interface TestConnection {
  confirmed(total: number): void
  text(message: string): void
  /** It ends. With the first one the test is over, and another test may be asked for. */
  end(): void
}

/** The session of a test: its connection, and the one its page may make beside it for sound alone. */
export interface TestStarted extends TestConnection {
  /**
   * The test's connection for sound alone, as a page makes one on a weak line. It serves the sound
   * of the test's camera and nothing else, takes no place either, and ends with the test. `null`:
   * the test has one already, or is over.
   */
  soundAlone(carrier: MediaCarrier): TestConnection | null
}

interface HeldTest {
  readonly ticket: string
  readonly expiresAt: number
  /** `null` until the ticket is spent. */
  readonly session: MediaSession | null
  /** Of its connection for sound alone. `null`: it has none now. */
  readonly sound: MediaSession | null
}

const EVERYBODY_ELSE: ReadonlySet<number> = new Set()

/** The judge of a test: live pictures of its one camera. It holds no place that a viewer could want. */
const testGate = (camera: number): StreamGate => ({
  mayPlay: (asked, kind) => asked === camera && kind === 'live',
  enter: ({ camera: asked, start }) =>
    asked === camera && start.kind === 'live'
      ? { ok: true, leave: () => {} }
      : {
          ok: false,
          refusal: { reason: 'not-found', fallback: false },
          detail: 'not the camera of the test',
        },
})

/** Makes the carrier of a connection that is open, whichever of the two it is. */
export type CarrierOf<T extends MediaCarrier = MediaCarrier> = (events: MediaCarrierEvents) => T

/** Every open connection of the media plane, on a socket or on a data channel, and their places. */
export class MediaConnections {
  private readonly open = new Map<string, Connection>()
  private readonly places: CameraPlaces
  /**
   * Of the streams on connections for sound alone: bounded as `places` are, and apart, so the sound
   * of a picture that has a place does not take a second one.
   */
  private readonly soundPlaces: CameraPlaces
  private stopped = false
  private readonly notRewritten: NotRewrittenLog
  private readonly book: SessionBook
  private readonly clock: SessionClock
  /** The one test of this hub: promised by its ticket, or running. */
  private test: HeldTest | null = null
  private tests = 0

  constructor(private readonly deps: MediaConnectionsDeps) {
    const perCamera = (): number => deps.settings().streamsPerCamera
    this.places = new CameraPlaces(perCamera)
    this.soundPlaces = new CameraPlaces(perCamera)
    this.notRewritten = new NotRewrittenLog(deps.logger)
    this.clock = deps.clock ?? systemClock
    this.book = new SessionBook(() => this.clock.wallNow())
  }

  get size(): number {
    return this.open.size
  }

  /**
   * Takes a place for a connection, before its handshake. `null` when it has one. The newest is
   * refused, never an older one ended, but for one of the same person whose client is gone.
   */
  reserve(caller: MediaConnectionCaller): NoPlace | null {
    const none = this.missing(caller)
    // Nobody makes room for somebody else, and not every place that is given up is one for this caller.
    const isFree =
      none === null ||
      this.ownOf(caller).some((own) => this.giveUp(own) && this.missing(caller) === null)
    if (!isFree) return none
    this.open.set(caller.connectionId, { caller, session: null, carrier: null })
    return null
  }

  private missing(caller: MediaConnectionCaller): NoPlace | null {
    const { connectionsPerHub, connectionsPerPerson } = this.deps.settings()
    const own = this.ownOf(caller)
    const sounds = own.filter(isForSound).length
    const soundsOfAll = [...this.open.values()].filter(isForSound).length
    if (caller.soundAlone === true) {
      if (soundsOfAll >= connectionsPerHub) return 'hub'
      // One beside each of their connections with pictures, and no more than those may be.
      return sounds < Math.min(own.length - sounds, connectionsPerPerson) ? null : 'person'
    }
    if (this.open.size - soundsOfAll >= connectionsPerHub) return 'hub'
    const taken = own.filter((one) => !isForSound(one)).map((one) => one.caller.place)
    return hasPlace(taken, caller.place, connectionsPerPerson) ? null : 'person'
  }

  private ownOf({ userId }: MediaConnectionCaller): readonly Connection[] {
    return [...this.open.values()].filter(({ caller }) => caller.userId === userId)
  }

  private giveUp({ caller, carrier }: Connection): boolean {
    return carrier?.giveUpIfGone?.() === true && !this.open.has(caller.connectionId)
  }

  /** Its socket is closed: the place is free. */
  free(connectionId: string): void {
    this.open.delete(connectionId)
  }

  /**
   * The connection is open: a session speaks on it from here. `null` when its place was given back
   * meanwhile, and then the caller closes it.
   */
  start<T extends MediaCarrier>(caller: MediaConnectionCaller, carrierOf: CarrierOf<T>): T | null {
    const connection = this.open.get(caller.connectionId)
    if (connection === undefined) return null
    const budget = new MessageBudget()
    const tooMany = (): boolean => {
      if (budget.take()) return false
      connection.session?.close('protocol-error', 'too many messages')
      return true
    }
    const { logger, settings, openerFor, recordedFor, clipsFor, talkFor, values } = this.deps
    const carrier = carrierOf({
      confirmed: (total) => connection.session?.confirmed(total),
      lost: (detail) => connection.session?.carrierLost(detail),
      asked: () => void tooMany(),
      text: (message) => {
        if (!tooMany()) connection.session?.receiveText(message)
      },
      binary: (message) => {
        if (!tooMany()) connection.session?.receiveBinary(message)
      },
    })
    const talk = talkFor?.(caller)
    const forSound = caller.soundAlone === true
    const session = new MediaSession({
      carrier,
      limits: { streams: settings().streamsPerConnection },
      liveProtocolDefault: this.deps.liveProtocolDefault(),
      gate: createReachGate(caller.reach, forSound ? this.soundPlaces : this.places, caller),
      live: openerFor(caller),
      ...(recordedFor === undefined || forSound ? {} : { recorded: recordedFor(caller) }),
      ...(clipsFor === undefined || forSound ? {} : { clips: clipsFor(caller) }),
      ...(forSound ? { soundAlone: true } : {}),
      ...(talk === undefined ? {} : { talk }),
      ...(values === undefined ? {} : { values }),
      valueReach: caller.values ?? null,
      logger,
      notRewritten: this.notRewritten,
      clock: this.clock,
      onStreamEnded: (facts) => this.book.streamEnded(caller.connectionId, facts),
      onEnded: (reason) => this.book.closed(caller.connectionId, reason),
    })
    connection.session = session
    connection.carrier = carrier
    this.book.opened(
      {
        connectionId: caller.connectionId,
        carrier: carrier.kind,
        place: caller.place,
        soundAlone: forSound,
        test: false,
        userId: caller.userId,
        username: caller.username,
      },
      () => session.snapshot(),
    )
    logger.info('media connection opened', {
      meta: {
        carrier: carrier.kind,
        connectionId: caller.connectionId,
        userId: caller.userId,
        connections: this.open.size,
      },
    })
    if (this.stopped) session.close(...STOPPED)
    return carrier
  }

  /** The open connections as they are now, and the last that ended. */
  sessions(): LiveSessionsAnswer {
    return this.book.answer()
  }

  /**
   * The ticket of the one test this hub runs at a time: spent once, by {@link startTest}. `null`
   * while a test runs or one is promised, and on a hub that stops.
   */
  testTicket(): string | null {
    const held = this.test
    const now = this.clock.now()
    const isTaken = held !== null && (held.session !== null || held.expiresAt > now)
    if (this.stopped || isTaken) return null
    const ticket = randomBytes(16).toString('base64url')
    this.test = { ticket, expiresAt: now + TEST_TICKET_TTL_MS, session: null, sound: null }
    return ticket
  }

  /**
   * The connection of a test, for the ticket that promised it. It is outside the connections of
   * people: it takes no place of theirs, is no watcher of the camera, opens live pictures of that one
   * camera only, with no talk, no recording and no clip, and never wakes a camera that sleeps.
   * `null`: not the ticket, or spent, or too old.
   */
  startTest(ticket: string, asked: TestAsked, carrier: MediaCarrier): TestStarted | null {
    const held = this.test
    const isGood = held !== null && held.session === null && held.ticket === ticket
    if (this.stopped || !isGood || held.expiresAt <= this.clock.now()) return null
    this.tests += 1
    const connectionId = `live-test-${String(this.tests)}`
    const { camera } = asked
    const { logger, openerFor } = this.deps
    const caller: MediaConnectionCaller = {
      connectionId,
      userId: 'live-test',
      credentialKey: null,
      username: null,
      reach: {
        live: new Set([camera]),
        recordings: EVERYBODY_ELSE,
        clips: EVERYBODY_ELSE,
        talk: EVERYBODY_ELSE,
      },
      place: 'app',
    }
    const live = testOpener(openerFor(caller))
    /** A connection of the test: outside the map of the people's, and in the book. */
    const connectionOf = (
      id: string,
      over: MediaCarrier,
      forSound: boolean,
      told: Pick<MediaSessionDeps, 'onStreamEnded' | 'onEnded'>,
    ): MediaSession => {
      const made = new MediaSession({
        carrier: over,
        limits: { streams: 1 },
        liveProtocolDefault: this.deps.liveProtocolDefault(),
        gate: testGate(camera),
        live,
        ...(forSound ? { soundAlone: true } : {}),
        logger,
        notRewritten: this.notRewritten,
        clock: this.clock,
        ...told,
      })
      const who = { connectionId: id, carrier: over.kind, place: caller.place }
      const facts = { ...who, soundAlone: forSound, test: true, userId: caller.userId }
      this.book.opened({ ...facts, username: null }, () => made.snapshot())
      logger.info('media test connection opened', {
        tags: { deviceId: camera },
        meta: { connectionId: id, soundAlone: forSound },
      })
      return made
    }
    const session = connectionOf(connectionId, carrier, false, {
      onStreamEnded: (facts) => {
        this.book.streamEnded(connectionId, facts)
        asked.onStreamEnded(facts)
      },
      onEnded: (reason) => {
        this.book.closed(connectionId, reason)
        const running = this.test
        if (running === null || running.session !== session) return
        this.test = null
        running.sound?.close('normal', 'the test is over')
      },
    })
    this.test = { ...held, session }
    const ofSession = (one: MediaSession): TestConnection => ({
      confirmed: (total) => one.confirmed(total),
      text: (message) => one.receiveText(message),
      end: () => one.close('normal', 'the test is over'),
    })
    return {
      ...ofSession(session),
      soundAlone: (over) => {
        const running = this.test
        if (running === null || running.session !== session || running.sound !== null) return null
        const soundId = `${connectionId}-sound`
        const sound: MediaSession = connectionOf(soundId, over, true, {
          onStreamEnded: (facts) => this.book.streamEnded(soundId, facts),
          onEnded: (reason) => {
            this.book.closed(soundId, reason)
            const now = this.test
            if (now !== null && now.sound === sound) this.test = { ...now, sound: null }
          },
        })
        this.test = { ...running, sound }
        return ofSession(sound)
      },
    }
  }

  /** Ends every connection, and every one that is let in from now on. */
  stop(): void {
    this.stopped = true
    this.endAll(...STOPPED)
  }

  /** The hub ends one connection. `false` when there is none, or it does not speak yet. */
  end(connectionId: string, reason: HubConnectionEnd): boolean {
    const session = this.open.get(connectionId)?.session
    if (session === undefined || session === null) return false
    session.close(reason, 'ended by the hub')
    return true
  }

  endAll(reason: MediaByeReason, detail: string): void {
    for (const { session } of [...this.open.values()]) session?.close(reason, detail)
    const test = this.test
    test?.sound?.close(reason, detail)
    test?.session?.close(reason, detail)
  }

  /**
   * One entry per stream that shows a camera: each is a person watching. A stream on a connection for
   * sound alone is the same watcher as one of the same person on their other connections, and counts
   * only where there is none.
   */
  watchedCameras(): readonly number[] {
    const all = [...this.open.values()]
    const watched = (ofSound: boolean): readonly Watched[] =>
      all
        .filter((one) => isForSound(one) === ofSound)
        .flatMap(({ caller, session }) =>
          (session?.cameras ?? []).map((camera) => ({ userId: caller.userId, camera })),
        )
    const counted = watched(false)
    const unmatched = [...counted]
    const alone = watched(true).filter(({ userId, camera }) => {
      const at = unmatched.findIndex((one) => one.userId === userId && one.camera === camera)
      if (at < 0) return true
      unmatched.splice(at, 1)
      return false
    })
    return [...counted, ...alone].map(({ camera }) => camera)
  }
}
