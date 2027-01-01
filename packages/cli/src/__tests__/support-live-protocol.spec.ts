import { describe, expect, it } from 'vitest'
import type { FetchFn, McpContext } from '../mcp/context.js'
import {
  liveProtocolCheck,
  liveProtocolSessions,
  liveProtocolTest,
} from '../mcp/support-live-protocol.js'
import { asProtectedTier, dryRunOf, gatedHub, writes } from './configure-fixtures.js'
import { noSessionContext } from './ops-fake-hub.js'

const TEST = 'streamBroker.runLiveProtocolTest'
const ARGS = { deviceId: 7, line: 'loss-3' } as const

const stream = (over: object = {}): object => ({
  stream: 1,
  deviceId: 7,
  shows: 'live',
  served: 'low',
  codecPath: 'as-is',
  reduced: null,
  codec: 'avc1.640028',
  width: 640,
  height: 360,
  sound: false,
  runs: 2,
  openMs: 4_000,
  firstPictureMs: 80,
  pictures: 100,
  leftOut: 3,
  stoodStill: 1,
  stoodStillLongestMs: 900,
  stoodStillReason: 'page behind',
  unconfirmedMs: 120,
  unconfirmedMaxMs: 800,
  pageBufferMs: null,
  soundFrames: null,
  soundShed: null,
  ended: null,
  ...over,
})

const connection = (over: object = {}): object => ({
  connectionId: 'c-1',
  carrier: 'web-socket',
  place: 'app',
  soundAlone: false,
  test: false,
  userId: 'u-1',
  username: 'ann',
  openedAt: 1_000,
  endedAt: null,
  endReason: null,
  roundTripMs: 12,
  waitingBytes: 0,
  unconfirmedBytes: 0,
  streams: [stream()],
  ...over,
})

const sessions = (over: object = {}): object => ({
  served: true,
  observedAt: 61_000,
  open: [connection()],
  ended: [
    connection({ connectionId: 'c-0', endedAt: 900, endReason: 'carrier-lost', streams: [] }),
  ],
  ...over,
})

const report = (receiving: object = {}, sound: object | null = null): object => ({
  scenario: {
    watch: 'live-low',
    audio: false,
    durationMs: 10_000,
    line: { kind: 'lossy', lossPercent: 3, roundTripMs: 40 },
  },
  followedMs: 10_000,
  receiving: {
    openedMs: 5,
    firstPictureMs: 90,
    pictures: 240,
    catchUp: 10,
    keyframes: 5,
    runs: 1,
    pictureKbps: 400.4,
    leftOut: 0,
    stoodStill: 0,
    stoodStillLongestMs: 0,
    pictureLateness: { medianMs: 10, p95Ms: 80, maxMs: 200 },
    soundFrames: 0,
    soundHoles: null,
    soundMissingMs: null,
    soundLateness: null,
    steps: [],
    ended: null,
    ...receiving,
  },
  sound,
  hub: {
    carrier: 'web-socket',
    deviceId: 7,
    stream: 1,
    reason: 'closed by the page',
    detail: null,
    openMs: 10_000,
  },
  timeline: [],
})

const answers = (over: { readonly [path: string]: unknown } = {}) => ({
  'streamBroker.getLiveProtocolDefault': { liveProtocolDefault: 'hub' },
  'streamBroker.listLiveProtocolSessions': sessions(),
  'localNetwork.getAddresses': {
    rows: [],
    roles: {
      appConnections: {
        flagged: [],
        resolved: [
          'https://hub.example.test',
          'http://192.0.2.10:4000',
          'https://self.example.test',
        ],
        source: 'automatic',
      },
      notificationTaps: { flagged: null, resolved: null, source: 'automatic' },
      internal: { flagged: null, resolved: null, source: 'automatic' },
      publicEndpoint: { flagged: null, resolved: 'https://hub.example.test', source: 'automatic' },
    },
    appLinkHub: null,
  },
  [TEST]: { ok: true, report: report() },
  ...over,
})

/** One address answers, one has a certificate nobody signed, one does not answer. */
const fetchOf: FetchFn = async (url) => {
  if (url.startsWith('https://self.')) {
    throw Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' },
    })
  }
  if (url.startsWith('http://')) {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
  }
  return new Response('')
}

const withFetch = (ctx: McpContext): McpContext => ({ ...ctx, fetch: fetchOf })

describe('live_protocol_check', () => {
  it('says what a player takes and judges each address from this computer', async () => {
    const checked = await liveProtocolCheck(withFetch(gatedHub(answers()).ctx))
    expect(checked).toMatchObject({ offered: true, unknown: [] })
    expect(JSON.stringify(checked)).toContain('no TURN relay')
    expect('addresses' in checked && checked.addresses).toMatchObject([
      {
        address: 'https://hub.example.test',
        roles: ['appConnections', 'publicEndpoint'],
        answers: true,
        certificate: 'trusted by this computer',
        problem: null,
      },
      { address: 'http://192.0.2.10:4000', answers: false },
      { address: 'https://self.example.test', answers: true },
    ])
    const text = JSON.stringify(checked)
    expect(text).toContain('DEPTH_ZERO_SELF_SIGNED_CERT')
    expect(text).toContain('a data channel')
  })

  it('a read that failed is unknown, never a no', async () => {
    const hub = gatedHub(
      answers({ 'streamBroker.listLiveProtocolSessions': new Error('No procedure found') }),
    )
    const checked = await liveProtocolCheck(withFetch(hub.ctx))
    expect(checked).toMatchObject({ offered: 'unknown' })
    expect('unknown' in checked && checked.unknown).toHaveLength(1)
  })
})

describe('live_protocol_sessions', () => {
  it('lists who is connected, over what, and what each stream does', async () => {
    const listed = await liveProtocolSessions(gatedHub(answers()).ctx)
    expect(listed).toMatchObject({
      status: 'ok',
      open: [
        {
          who: 'ann',
          openForS: 60,
          roundTripMs: 12,
          streams: [
            {
              camera: 7,
              quality: 'low',
              size: '640x360',
              sourceDialledAgain: 1,
              leftOut: 3,
              stoodStill: 1,
              stoodStillReason: 'page behind',
            },
          ],
        },
      ],
      endedLast: [{ connectionId: 'c-0', ended: 'carrier-lost' }],
    })
    expect(JSON.stringify(listed)).toContain('an address with TLS')
  })

  it('names a hub without the plane, and a test as a test', async () => {
    const none = gatedHub(
      answers({ 'streamBroker.listLiveProtocolSessions': sessions({ served: false, open: [] }) }),
    )
    expect(await liveProtocolSessions(none.ctx)).toMatchObject({ status: 'not-served' })
    const tested = gatedHub(
      answers({
        'streamBroker.listLiveProtocolSessions': sessions({
          open: [connection({ test: true, username: null, userId: 'live-test' })],
        }),
      }),
    )
    expect(await liveProtocolSessions(tested.ctx)).toMatchObject({
      open: [{ who: 'a test of the hub' }],
    })
  })
})

describe('live_protocol_test', () => {
  const runs = (calls: readonly { readonly path: string }[]): number =>
    calls.filter((call) => call.path === TEST).length

  it('answers no-session without a hub and refuses a credential that is not admin', async () => {
    expect(await liveProtocolTest(noSessionContext(), ARGS, undefined)).toMatchObject({
      status: 'no-session',
    })
    const hub = gatedHub(answers())
    const ctx = await asProtectedTier(hub.ctx)
    expect(await liveProtocolTest(ctx, ARGS, undefined)).toMatchObject({ status: 'refused' })
    expect(runs(hub.calls)).toBe(0)
  })

  it('the preview says what it costs and runs nothing', async () => {
    const hub = gatedHub(answers())
    const view = dryRunOf(await liveProtocolTest(hub.ctx, ARGS, undefined))
    expect(view.token).toBeDefined()
    expect(view.describe).toMatchObject({ camera: 7, line: 'loss-3', seconds: 10 })
    expect(writes(hub.calls)).toEqual([])
  })

  it('a camera that refuses says why, and not that the hub did not answer', async () => {
    const refused = report({ openedMs: null, firstPictureMs: null, ended: 'battery-asleep' })
    const hub = gatedHub(answers({ [TEST]: { ok: true, report: refused } }))
    const token = dryRunOf(await liveProtocolTest(hub.ctx, ARGS, undefined)).token
    const done = JSON.stringify(await liveProtocolTest(hub.ctx, ARGS, token))
    expect(done).toContain('battery-asleep')
    expect(done).not.toContain('never answered')
  })

  it('the confirm runs it once and gives a short report with a verdict', async () => {
    const hub = gatedHub(answers())
    const token = dryRunOf(await liveProtocolTest(hub.ctx, ARGS, undefined)).token
    const done = JSON.stringify(await liveProtocolTest(hub.ctx, ARGS, token))
    expect(done).toContain('fine on this line')
    expect(done).toContain('"pictureKbps":400')
    expect(done).not.toContain('timeline')
    expect(runs(hub.calls)).toBe(1)
    expect(hub.calls.find((call) => call.path === TEST)?.input).toEqual(ARGS)
    expect(await liveProtocolTest(hub.ctx, ARGS, token)).toMatchObject({ status: 'refused' })
    expect(runs(hub.calls)).toBe(1)
  })

  it('says that a hub did not report the travel of the sound, and does not fail on its answer', async () => {
    const older = Object.fromEntries(Object.entries(report()).filter(([key]) => key !== 'sound'))
    const hub = gatedHub(answers({ [TEST]: { ok: true, report: older } }))
    const token = dryRunOf(await liveProtocolTest(hub.ctx, ARGS, undefined)).token
    const done = await liveProtocolTest(hub.ctx, ARGS, token)
    expect(JSON.stringify(done)).toContain('fine on this line')
    expect(JSON.stringify(done)).toContain('"sound":"not reported by this hub"')
  })

  it('names the holes of each place of the sound, and a connection that was still being made', async () => {
    const carried = { frames: 90, holes: 0, missingMs: 0, lateness: null }
    const travel = {
      place: 'own-connection',
      moves: [{ atMs: 6_200, to: 'own-connection' }],
      lateSigns: 4,
      connection: 'made',
      beside: carried,
      apart: { ...carried, holes: 2, missingMs: 320 },
    }
    const hub = gatedHub(answers({ [TEST]: { ok: true, report: report({}, travel) } }))
    const token = dryRunOf(await liveProtocolTest(hub.ctx, ARGS, undefined)).token
    const done = JSON.stringify(await liveProtocolTest(hub.ctx, ARGS, token))
    expect(done).toContain('2 hole(s) in the sound on its own connection, 320 ms in all')
    const making = {
      ...travel,
      place: 'beside-pictures',
      moves: [],
      connection: 'being-made',
      apart: null,
    }
    const late = gatedHub(answers({ [TEST]: { ok: true, report: report({}, making) } }))
    const again = dryRunOf(await liveProtocolTest(late.ctx, ARGS, undefined)).token
    const told = JSON.stringify(await liveProtocolTest(late.ctx, ARGS, again))
    expect(told).toContain('fine on this line')
    expect(told).toContain('"ownConnection":"being-made"')
  })

  it('says where the sound travelled, and what each of the two places brought', async () => {
    const beside = {
      frames: 90,
      holes: 0,
      missingMs: 0,
      lateness: { medianMs: 186, p95Ms: 400, maxMs: 700 },
    }
    const apart = {
      frames: 210,
      holes: 0,
      missingMs: 0,
      lateness: { medianMs: 3, p95Ms: 60, maxMs: 90 },
    }
    const moved = {
      place: 'own-connection',
      moves: [{ atMs: 6_200.4, to: 'own-connection' }],
      lateSigns: 4,
      connection: 'made',
      beside,
      apart,
    }
    const hub = gatedHub(answers({ [TEST]: { ok: true, report: report({}, moved) } }))
    const token = dryRunOf(await liveProtocolTest(hub.ctx, ARGS, undefined)).token
    const done = await liveProtocolTest(hub.ctx, ARGS, token)
    expect(JSON.stringify(done)).toContain('fine on this line')
    expect(JSON.stringify(done)).toContain(
      JSON.stringify({
        travelled: 'own-connection',
        moves: [{ atMs: 6_200, to: 'own-connection' }],
        seenLate: 4,
        ownConnection: 'made',
        besidePictures: { frames: 90, lateness: beside.lateness, holes: 0, missingMs: 0 },
        onItsOwnConnection: { frames: 210, lateness: apart.lateness, holes: 0, missingMs: 0 },
      }),
    )
    const stuck = {
      ...moved,
      place: 'beside-pictures',
      moves: [],
      connection: 'not-made',
      apart: null,
    }
    const other = gatedHub(answers({ [TEST]: { ok: true, report: report({}, stuck) } }))
    const again = dryRunOf(await liveProtocolTest(other.ctx, ARGS, undefined)).token
    const said = JSON.stringify(await liveProtocolTest(other.ctx, ARGS, again))
    expect(said).toContain('no connection of its own could be made')
    expect(said).toContain('"onItsOwnConnection":null')
    // A test without sound has nothing to say of it.
    const silent = gatedHub(answers())
    const third = dryRunOf(await liveProtocolTest(silent.ctx, ARGS, undefined)).token
    expect(JSON.stringify(await liveProtocolTest(silent.ctx, ARGS, third))).toContain(
      '"sound":null',
    )
  })

  it('names what went wrong, and a hub that is busy with another test', async () => {
    const bad = report({ stoodStill: 2, stoodStillLongestMs: 2_500, leftOut: 40 })
    const hub = gatedHub(answers({ [TEST]: { ok: true, report: bad } }))
    const token = dryRunOf(await liveProtocolTest(hub.ctx, ARGS, undefined)).token
    const done = JSON.stringify(await liveProtocolTest(hub.ctx, ARGS, token))
    expect(done).toContain('stood still 2 time(s), longest 2500 ms')
    expect(done).toContain('40 picture(s) were left out')
    const busy = gatedHub(answers({ [TEST]: { ok: false, reason: 'busy' } }))
    const again = dryRunOf(await liveProtocolTest(busy.ctx, ARGS, undefined)).token
    expect(JSON.stringify(await liveProtocolTest(busy.ctx, ARGS, again))).toContain('Another test')
  })
})
