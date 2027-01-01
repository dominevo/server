/**
 * A test of the live protocol that the hub runs against itself (planning#1792, D1345): the test's page
 * is here, on a carrier in memory, and the line between the two is the one that was named. The
 * connection is a test by its ticket: it has no place of a viewer and no talk, and it ends with the
 * scenario.
 */
import {
  encodeMediaText,
  LIVE_TEST_DEFAULT_S,
  type LiveHubSide,
  type LiveTestLine,
  type LiveTestLineName,
  type LiveTestRequest,
  type LiveTestResult,
  type LiveTestScenario,
} from '@dominevo/types'
import { type SessionClock, systemClock } from '../media-session/session-clock.js'
import type { MediaConnections } from '../media-socket/media-connections.js'
import { type LiveTestLink, runLiveTest, saysOver } from './live-test.js'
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

export async function runHubTest(
  deps: HubTestDeps,
  request: LiveTestRequest,
): Promise<LiveTestResult> {
  const { connections, clock = systemClock, random } = deps
  const ticket = connections.testTicket()
  if (ticket === null) return { ok: false, reason: 'busy' }
  const scenario = scenarioOf(request)
  const ended: LiveHubSide[] = []
  const loop = new LoopCarrier(clock)
  const shaped = shapeCarrier(loop, scenario.line, clock, random)
  const asked = {
    camera: request.deviceId,
    onStreamEnded: (facts: LiveHubSide) => {
      const detail = facts.detail === null ? null : withoutAddresses(facts.detail)
      ended.push({ ...facts, detail })
    },
  }
  const started = connections.startTest(ticket, asked, shaped.carrier)
  if (started === null) return { ok: false, reason: 'busy' }
  // Before anything is delivered: the carrier hands over in a later turn.
  loop.onConfirmed = (total) => shaped.confirmed(total, (all) => started.confirmed(all))
  try {
    started.text(encodeMediaText({ t: 'hello', caps: [] }))
    const link: LiveTestLink = {
      say: saysOver(shaped, (message) => started.text(encodeMediaText(message))),
      listen: (heard) => {
        loop.onArrived = heard
        return () => {
          loop.onArrived = () => {}
        }
      },
    }
    const report = await runLiveTest({
      scenario,
      camera: request.deviceId,
      accept: ACCEPTS_AS_IS,
      link,
      hubSide: () => ended.at(-1) ?? null,
      clock,
    })
    return { ok: true, report }
  } finally {
    started.end()
  }
}
