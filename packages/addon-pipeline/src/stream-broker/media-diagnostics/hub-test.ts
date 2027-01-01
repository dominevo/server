/**
 * A test of the live protocol that the hub runs against itself (planning#1792, D1345): the test's page
 * is here, on a carrier in memory, and the line between the two is the one that was named. The
 * connection is a test by its ticket: it has no place of a viewer and no talk, and it ends with the
 * scenario. Where its sound arrives late the test's page makes a second connection for it, as a page
 * does, on a line of the same kind that is its own.
 */
import {
  LIVE_TEST_DEFAULT_S,
  type LiveHubSide,
  type LiveTestLine,
  type LiveTestLineName,
  type LiveTestRequest,
  type LiveTestResult,
  type LiveTestScenario,
} from '@dominevo/types'
import type {
  ConnectionPurpose,
  DialCarrier,
} from '@dominevo/ui-library/media-player/without-screen'
import type { MediaCarrier } from '../media-session/index.js'
import { type SessionClock, systemClock } from '../media-session/session-clock.js'
import type {
  MediaConnections,
  TestConnection,
  TestStarted,
} from '../media-socket/media-connections.js'
import { dialOver, runLiveTest, type TestLine } from './live-test.js'
import { LoopCarrier } from './loop-carrier.js'
import { shapeCarrier } from './shaped-line.js'
import { withoutAddresses } from './without-addresses.js'

/** There and back on the lines that lose packets: a connection from outside the home. */
const LOSSY_ROUND_TRIP_MS = 40

const lossy = (lossPercent: number): LiveTestLine => ({
  kind: 'lossy',
  lossPercent,
  roundTripMs: LOSSY_ROUND_TRIP_MS,
})

export const LIVE_TEST_LINE_OF: Readonly<Record<LiveTestLineName, LiveTestLine>> = {
  good: { kind: 'as-is' },
  'loss-1': lossy(1),
  'loss-3': lossy(3),
  'loss-5': lossy(5),
}

export function scenarioOf(request: LiveTestRequest): LiveTestScenario {
  return {
    watch: `live-${request.profile ?? 'low'}`,
    audio: request.audio === true,
    durationMs: (request.durationS ?? LIVE_TEST_DEFAULT_S) * 1_000,
    line: LIVE_TEST_LINE_OF[request.line ?? 'good'],
  }
}

export interface HubTestDeps {
  readonly connections: Pick<MediaConnections, 'testTicket' | 'startTest'>
  readonly clock?: SessionClock
  readonly random?: () => number
}

/** The test decodes nothing: it names no codec, and the hub gives it the camera's own. */
const ACCEPTS_AS_IS = { yes: [], no: [] }

/** The test's end of one of its connections: the carrier in memory, and the line in front of it. */
function lineOf(
  scenario: LiveTestScenario,
  clock: SessionClock,
  random: (() => number) | undefined,
  begin: (carrier: MediaCarrier) => TestConnection | null,
): DialCarrier {
  return (events) => {
    const loop = new LoopCarrier(clock)
    const shaped = shapeCarrier(loop, scenario.line, clock, random)
    const started = begin(shaped.carrier)
    const ends = new Set<() => void>()
    // Before anything is delivered: the carrier hands over in a later turn.
    loop.onConfirmed = (total) => shaped.confirmed(total, (all) => started?.confirmed(all))
    loop.onClosed = () => {
      for (const ended of [...ends]) ended()
    }
    // No place for it: it ends as a socket that was refused does, a moment after it was dialled.
    if (started === null) clock.after(0, () => loop.close())
    const line: TestLine = {
      hand: (text) => started?.text(text),
      listen: (heard, ended) => {
        loop.onArrived = heard
        ends.add(ended)
      },
      end: () => started?.end(),
    }
    return dialOver(line, shaped)(events)
  }
}

export async function runHubTest(
  deps: HubTestDeps,
  request: LiveTestRequest,
): Promise<LiveTestResult> {
  const { connections, clock = systemClock, random } = deps
  const ticket = connections.testTicket()
  if (ticket === null) return { ok: false, reason: 'busy' }
  const scenario = scenarioOf(request)
  const ended: LiveHubSide[] = []
  const asked = {
    camera: request.deviceId,
    onStreamEnded: (facts: LiveHubSide) => {
      const detail = facts.detail === null ? null : withoutAddresses(facts.detail)
      ended.push({ ...facts, detail })
    },
  }
  const test: { started: TestStarted | null } = { started: null }
  /** The ticket is spent by the first connection; the one for sound alone is made beside it. */
  const dial = (purpose?: ConnectionPurpose): DialCarrier =>
    lineOf(scenario, clock, random, (carrier) => {
      if (purpose === 'sound') return test.started?.soundAlone(carrier) ?? null
      const made = connections.startTest(ticket, asked, carrier)
      test.started ??= made
      return made
    })
  try {
    const report = await runLiveTest({
      scenario,
      camera: request.deviceId,
      accept: ACCEPTS_AS_IS,
      dial,
      hubSide: () => ended.at(-1) ?? null,
      clock,
    })
    // The ticket was not taken: another test holds the place.
    if (test.started === null) return { ok: false, reason: 'busy' }
    return { ok: true, report }
  } finally {
    test.started?.end()
  }
}
