/**
 * One test of the live protocol (planning#1792): a real stream on a connection of its own, followed
 * from both ends for the length of its scenario, and one report of it.
 */
import {
  decodeHubMessage,
  HUB_TO_PAGE_KINDS,
  type LiveHubSide,
  type LiveTestReport,
  type LiveTestScenario,
  type LiveTimelineEvent,
  MediaReassembler,
  type PageMessage,
  ReceivingMeter,
} from '@dominevo/types'
import type { SessionClock } from '../media-session/session-clock.js'
import type { ShapedCarrier } from './shaped-line.js'

const STREAM = 1
/** When a picture is confirmed, as a page does it. */
const CONFIRM_EVERY_MS = 250
const CONFIRM_EVERY_BYTES = 256 * 1024
const PROFILES = {
  'live-low': 'low',
  'live-mid': 'mid',
  'live-high': 'high',
  'live-auto': 'auto',
  sound: 'low',
} as const

/** The test's own connection, past its `hello` and `welcome`. */
export interface LiveTestLink {
  say(message: PageMessage): void
  /** Every message of the hub from now on. @returns stops it. */
  listen(heard: (message: string | Uint8Array) => void): () => void
}

/**
 * What the test's page says, over a line that is shaped: its `ack` takes the way back of that line, as
 * on a real one, and the rest is heard at once.
 */
export function saysOver(
  shaped: Pick<ShapedCarrier, 'acked'>,
  hear: (message: PageMessage) => void,
): LiveTestLink['say'] {
  return (message) => {
    if (message.t === 'ack') shaped.acked(() => hear(message))
    else hear(message)
  }
}

export interface LiveTestInput {
  readonly scenario: LiveTestScenario
  readonly camera: number
  /** What the device that receives can decode, as a page says it. */
  readonly accept: Extract<PageMessage, { t: 'open' }>['accept']
  readonly link: LiveTestLink
  /** The hub's numbers of the stream once it ended. Absent: only the receiving end is read. */
  readonly hubSide?: () => LiveHubSide | null
  readonly clock: Pick<SessionClock, 'now' | 'after'>
}

/** What the page of the test asks for. */
export function openOf(
  scenario: LiveTestScenario,
  camera: number,
  accept: LiveTestInput['accept'],
): Extract<PageMessage, { t: 'open' }> {
  const isSoundOnly = scenario.watch === 'sound'
  return {
    t: 'open',
    stream: STREAM,
    camera,
    start: { kind: 'live', intent: 'play' },
    profile: PROFILES[scenario.watch],
    accept,
    audio: isSoundOnly || scenario.audio,
    talk: false,
    ...(isSoundOnly ? { pictures: false } : {}),
  }
}

export function runLiveTest(input: LiveTestInput): Promise<LiveTestReport> {
  const { scenario, camera, accept, link, clock } = input
  const meter = new ReceivingMeter(STREAM)
  const reader = new MediaReassembler({ accept: HUB_TO_PAGE_KINDS })
  const startedAt = clock.now()
  const since = (): number => clock.now() - startedAt
  let confirmedAt = Number.NEGATIVE_INFINITY
  let unconfirmed = 0
  const stop = link.listen((message) => {
    if (typeof message === 'string') {
      const read = decodeHubMessage(message)
      if (read.ok) meter.text(read.value, since())
      return
    }
    const taken = reader.take(message)
    if (taken.status !== 'complete') return
    const { header, payload } = taken.message
    meter.media(header, payload.byteLength, since())
    if (header.kind !== 'video-unit') return
    // As a page does: the hub leaves out pictures that nobody confirmed.
    unconfirmed += payload.byteLength
    if (since() - confirmedAt < CONFIRM_EVERY_MS && unconfirmed < CONFIRM_EVERY_BYTES) return
    confirmedAt = since()
    unconfirmed = 0
    link.say({ t: 'ack', stream: STREAM, seq: header.seq, bufferMs: 0 })
  })
  link.say(openOf(scenario, camera, accept))
  return new Promise((resolve, reject) => {
    const finish = (): LiveTestReport => {
      const followedMs = since()
      const receiving = meter.report(followedMs)
      if (receiving.ended === null) link.say({ t: 'close', stream: STREAM })
      stop()
      const hub = input.hubSide?.() ?? null
      const ended: readonly LiveTimelineEvent[] =
        hub === null ? [] : [{ atMs: followedMs, side: 'hub', what: 'ended', detail: hub.reason }]
      return { scenario, followedMs, receiving, hub, timeline: [...meter.timeline, ...ended] }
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
