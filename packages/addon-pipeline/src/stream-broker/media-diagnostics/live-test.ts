/**
 * One test of the live protocol (planning#1792): a real stream on a connection of its own, followed
 * from both ends for the length of its scenario, and one report of it.
 *
 * The test's page is the player's own code without a screen: its connection (`HubLink`), and for a
 * stream with sound the part that moves the sound to a connection of its own on a weak line
 * (`SoundApart`). So the sound of a test travels where the sound of a page would, and the report
 * says where that was.
 */
import {
  decodeHubMessage,
  decodePageMessage,
  HUB_TO_PAGE_KINDS,
  type LiveHubSide,
  type LiveSoundConnection,
  type LiveSoundMove,
  type LiveSoundPlace,
  type LiveSoundTravel,
  type LiveTestReport,
  type LiveTestScenario,
  type LiveTimelineEvent,
  MediaQualitySchema,
  MediaReassembler,
  type PageMessage,
  ReceivingMeter,
} from '@dominevo/types'
import {
  type ConnectionPurpose,
  type DialCarrier,
  HubLink,
  SOUND_SIGN_APART_MS,
  SoundApart,
} from '@dominevo/ui-library/media-player/without-screen'
import type { SessionClock } from '../media-session/session-clock.js'
import type { ShapedCarrier } from './shaped-line.js'
import { SCREEN_TICK_MS, TestScreen } from './test-screen.js'
import { type SoundOfTestStream, type TestOpen, TestStream } from './test-stream.js'

const PROFILES = {
  'live-low': 'low',
  'live-mid': 'mid',
  'live-high': 'high',
  'live-auto': 'auto',
  sound: 'low',
} as const
/** The page of a test has no address: its connections are dialled for it. */
const TEST_HUB_URL = 'https://hub.invalid'
/** Samples in a frame of the sound the hub sends. */
const FRAME_SAMPLES = 1024
const MOVES_MAX = 64
/** One place less than a report holds: the last word of the hub is added to it. */
const TIMELINE_MAX = 1_023

/** The hub's end of a connection of the test, where both ends are in one process. */
export interface TestLine {
  /** What the page says, handed to the hub's session. */
  readonly hand: (text: string) => void
  /** Every message of the hub from now on, and the end of the connection where the hub ends it. */
  readonly listen: (heard: (message: string | Uint8Array) => void, ended: () => void) => void
  /** The page ends the connection. */
  readonly end: () => void
}

/**
 * The page's end of such a connection, over a line that is shaped: its `ack` takes the way back of
 * that line, as on a real one, and the rest is heard at once.
 */
export function dialOver(line: TestLine, shaped: Pick<ShapedCarrier, 'acked'>): DialCarrier {
  return (events) => {
    let isOpen = true
    line.listen(
      (message) => {
        if (isOpen) events.message(message)
      },
      () => {
        if (!isOpen) return
        isOpen = false
        events.closed(null)
      },
    )
    return {
      kind: 'websocket',
      waitingBytes: 0,
      send: (data) => {
        // The page of a test has no voice.
        if (!isOpen || typeof data !== 'string') return
        const said = decodePageMessage(data)
        if (said.ok && said.value.t === 'ack') shaped.acked(() => line.hand(data))
        else line.hand(data)
      },
      close: () => {
        if (!isOpen) return
        isOpen = false
        line.end()
      },
    }
  }
}

export interface LiveTestInput {
  readonly scenario: LiveTestScenario
  readonly camera: number
  /** What the device that receives can decode, as a page says it. */
  readonly accept: Extract<PageMessage, { t: 'open' }>['accept']
  /**
   * How the test's page reaches the hub. With `sound`: for its connection for sound alone, which
   * the page asks for only on a line that carries its sound badly. `null`: none can be made.
   */
  readonly dial: (purpose?: ConnectionPurpose) => DialCarrier | null
  /** The hub's numbers of the stream once it ended. Absent: only the receiving end is read. */
  readonly hubSide?: () => LiveHubSide | null
  readonly clock: Pick<SessionClock, 'now' | 'after'>
}

/** What the page of the test asks for. */
export function openOf(
  scenario: LiveTestScenario,
  camera: number,
  accept: LiveTestInput['accept'],
): TestOpen {
  const isSoundOnly = scenario.watch === 'sound'
  return {
    t: 'open',
    camera,
    start: { kind: 'live', intent: 'play' },
    profile: PROFILES[scenario.watch],
    accept,
    audio: isSoundOnly || scenario.audio,
    talk: false,
    ...(isSoundOnly ? { pictures: false } : {}),
  }
}

/** What the connection for sound alone brought, read beside the page that listens to it. */
class SoundConnectionTap {
  readonly meter = new ReceivingMeter(null)
  /** The page asked for the connection, whether or not one could be dialled. */
  wasAsked = false
  madeAtMs: number | null = null
  /** Dialled, and neither answered nor over. */
  private waiting = 0
  private reader = new MediaReassembler({ accept: HUB_TO_PAGE_KINDS })

  constructor(private readonly since: () => number) {}

  /** `being-made`: one was dialled and had not answered yet. */
  get outcome(): LiveSoundConnection {
    if (!this.wasAsked) return 'not-asked'
    if (this.madeAtMs !== null) return 'made'
    return this.waiting > 0 ? 'being-made' : 'not-made'
  }

  over(dial: DialCarrier): DialCarrier {
    return (events) => {
      this.reader = new MediaReassembler({ accept: HUB_TO_PAGE_KINDS })
      let isWaiting = true
      this.waiting += 1
      const settled = (): void => {
        if (isWaiting) this.waiting -= 1
        isWaiting = false
      }
      const carrier = dial({
        ...events,
        message: (data) => {
          if (this.hears(data)) settled()
          events.message(data)
        },
        closed: (why) => {
          settled()
          events.closed(why)
        },
      })
      return {
        kind: carrier.kind,
        get waitingBytes(): number {
          return carrier.waitingBytes
        },
        send: (data) => carrier.send(data),
        close: (code) => {
          settled()
          carrier.close(code)
        },
      }
    }
  }

  /** @returns the hub answered the dial with this message. */
  private hears(data: string | Uint8Array): boolean {
    const atMs = this.since()
    if (typeof data === 'string') {
      const read = decodeHubMessage(data)
      if (!read.ok) return false
      if (read.value.t === 'welcome') {
        this.madeAtMs ??= atMs
        return true
      }
      // Another stream for the sound, as after the pictures changed their quality: another clock.
      if (read.value.t === 'opened') this.meter.anotherStream()
      this.meter.text(read.value, atMs)
      return false
    }
    const taken = this.reader.take(data)
    if (taken.status !== 'complete') return false
    this.meter.media(taken.message.header, taken.message.payload.byteLength, atMs)
    return false
  }
}

const noConnection = (scenario: LiveTestScenario, detail: string): LiveTestReport => ({
  scenario,
  followedMs: 0,
  receiving: new ReceivingMeter(null).report(0),
  sound: null,
  hub: null,
  timeline: [{ atMs: 0, side: 'receiving', what: 'no connection', detail }],
})

const byTime = (one: LiveTimelineEvent, other: LiveTimelineEvent): number => one.atMs - other.atMs

export async function runLiveTest(input: LiveTestInput): Promise<LiveTestReport> {
  const { scenario, camera, accept, dial, clock } = input
  const now = (): number => clock.now()
  let startedAt = now()
  const since = (): number => now() - startedAt
  const movesSound = scenario.watch !== 'sound' && scenario.audio
  const tap = new SoundConnectionTap(since)
  const link = new HubLink(
    {
      mintTicket: () => Promise.resolve({ ok: true, ticket: null }),
      dialerOf: (_hubUrl, _ticket, purpose) => {
        if (purpose === undefined) return dial()
        tap.wasAsked = true
        const forSound = movesSound ? dial(purpose) : null
        return forSound === null ? null : tap.over(forSound)
      },
      now,
    },
    TEST_HUB_URL,
  )
  const taken = await link.acquire({ atOnce: true })
  if (!taken.ok) {
    link.close()
    return noConnection(scenario, taken.kind === 'cannot' ? taken.limit : taken.detail)
  }
  startedAt = now()

  const noted: LiveTimelineEvent[] = []
  const notes = (what: string, detail: string | null): void => {
    noted.push({ atMs: since(), side: 'receiving', what, detail })
  }
  const moves: LiveSoundMove[] = []
  let place: LiveSoundPlace = 'beside-pictures'
  let lateSigns = 0
  let signAt = Number.NEGATIVE_INFINITY
  let frameMs = 0
  let apart: SoundApart | null = null
  let stream: TestStream | null = null
  let beside: ReceivingMeter | null = null
  const screen = new TestScreen({
    now,
    late: () => {
      const at = now()
      if (at - signAt >= SOUND_SIGN_APART_MS) {
        signAt = at
        lateSigns += 1
        notes('sound late', null)
      }
      apart?.lateSeen()
    },
  })
  /** What the view plays, whichever connection brought it. */
  const played: SoundOfTestStream = {
    isAsked: true,
    config: (_part, config) => {
      if (config !== null) frameMs = (FRAME_SAMPLES * 1000) / config.sampleRate
    },
    frame: (_part, timeMs) => {
      // Given by the other connection, at its time on the pictures' clock: no hole beside them.
      if (apart?.carries === true) beside?.soundElsewhere(timeMs)
      screen.sound(timeMs, frameMs)
    },
  }
  const seesPlace = (): void => {
    const where = apart?.carries === true ? 'own-connection' : 'beside-pictures'
    if (where === place) return
    place = where
    if (moves.length < MOVES_MAX) moves.push({ atMs: since(), to: where })
    notes('sound moved', where)
  }
  if (movesSound) {
    apart = new SoundApart({
      link: link.sound,
      camera,
      sound: played,
      talks: false,
      pictures: () => {
        const shown = stream?.liveClock ?? null
        return shown === null ? [] : [shown]
      },
      pictureAt: () => stream?.pictureArrivedAt ?? null,
      isLive: () => stream?.isOpened === true,
      profile: () => {
        const served = MediaQualitySchema.safeParse(stream?.served)
        return served.success ? served.data : PROFILES[scenario.watch]
      },
      isTalking: () => false,
      changed: () => {
        stream?.fitsSound()
        seesPlace()
      },
      talk: () => undefined,
      now,
    })
  }
  stream = new TestStream({
    connection: taken.connection,
    open: openOf(scenario, camera, accept),
    meterOf: (id) => new ReceivingMeter(id),
    sound: apart?.ofPictures ?? null,
    changed: () => apart?.fit(),
    begins: () => screen.begins(),
    picture: (timeMs) => screen.picture(timeMs),
    since,
    now,
  })
  const meter = stream.open()
  beside = meter
  if (meter === null) {
    apart?.close()
    link.close()
    return noConnection(scenario, 'no room for a stream')
  }
  apart?.begin()
  let stopLooking: (() => void) | null = null
  const looks = (): void => {
    stopLooking = clock.after(SCREEN_TICK_MS, () => {
      screen.tick()
      looks()
    })
  }
  if (apart !== null) looks()

  const opened = stream
  return new Promise((resolve, reject) => {
    const finish = (): LiveTestReport => {
      const followedMs = since()
      stopLooking?.()
      seesPlace()
      const receiving = meter.report(followedMs)
      if (receiving.ended === null) opened.close()
      // Read before the rest is closed: the hub's last word is of the stream that was opened.
      const hub = input.hubSide?.() ?? null
      const sound: LiveSoundTravel | null =
        apart === null
          ? null
          : {
              place,
              moves,
              lateSigns,
              connection: tap.outcome,
              beside: meter.soundCarried,
              apart: tap.madeAtMs === null ? null : tap.meter.soundCarried,
            }
      if (tap.madeAtMs !== null) {
        noted.push({
          atMs: tap.madeAtMs,
          side: 'receiving',
          what: 'sound connection',
          detail: null,
        })
      }
      apart?.close()
      link.close()
      const ended: readonly LiveTimelineEvent[] =
        hub === null ? [] : [{ atMs: followedMs, side: 'hub', what: 'ended', detail: hub.reason }]
      const told = [...meter.timeline, ...noted].sort(byTime).slice(-TIMELINE_MAX)
      return { scenario, followedMs, receiving, sound, hub, timeline: [...told, ...ended] }
    }
    clock.after(scenario.durationMs, () => {
      // a failure here has to reach the caller, who gives the test's place back
      try {
        resolve(finish())
      } catch (err) {
        reject(err)
      }
    })
  })
}
