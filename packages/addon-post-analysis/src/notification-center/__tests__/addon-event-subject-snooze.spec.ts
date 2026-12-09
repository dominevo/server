/**
 * "Silence only the series of this notification" (planning#907).
 *
 * The chain is the real one: a raw `addon.event` bus event → intake → outbox
 * row → drain → minted snooze button → the real `NcActionPlane` over the minted
 * URL → a payload-filtered window that gates the NEXT events of the same rule.
 * The addon names the subject on its kind (`snoozeKey`); no operator setting.
 */

import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import {
  createEvent,
  EventCategory,
  NcRuleInputSchema,
  type ListedAddonEventKind,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcActionPlane } from '../action-plane.js'
import { buildActionUrl } from '../action-token.js'
import type { NcSendInput, NcTargetRef } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort } from './support/nc-test-deps.js'

const BASE = 'https://dominevo.example.top'
const ROUTE_PREFIX = '/addon/pipeline-analytics/nc-action'
const SECRET = 'per-install-secret'
const KIND_ID = 'series-scraper/new-episode'

function declared(snoozeKey: string | undefined): ListedAddonEventKind {
  return {
    addonId: 'series-scraper',
    id: KIND_ID,
    nodeId: 'hub',
    kind: 'new-episode',
    label: { key: 'addon:events.new-episode', en: 'New episode' },
    group: 'addons',
    noise: false,
    payload: {
      type: 'object',
      properties: { series: { type: 'string' }, episode: { type: 'number' } },
    },
    ...(snoozeKey === undefined ? {} : { snoozeKey }),
  }
}

/** A real `ServerResponse` that keeps the body instead of writing it to a socket. */
class CapturedResponse extends ServerResponse {
  body = ''
  override end(chunk?: unknown): this {
    if (typeof chunk === 'string') this.body = chunk
    return this
  }
}

/** A real `IncomingMessage` for the public action route. */
function actionRequest(path: string): IncomingMessage {
  const req = new IncomingMessage(new Socket())
  req.url = path
  req.method = 'POST'
  return req
}

const centers: NotificationCenter[] = []
afterEach(async () => {
  await Promise.all(centers.map((c) => c.stop()))
  centers.length = 0
})

async function makeHarness(snoozeKey: string | undefined, owned = true) {
  const world = makeNcRecords()
  const targets: readonly NcTargetRef[] = [
    {
      id: 'target-1',
      addonId: 'notifiers',
      name: 'phone',
      kind: 'zentik',
      enabled: true,
      ...(owned ? { ownerUserId: 'alice' } : {}),
    },
  ]
  const sends: NcSendInput[] = []
  let built: NotificationCenter | null = null
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: ncPruneWindowsPort(),
    dispatcher: {
      listTargets: async () => targets,
      send: async (input) => {
        sends.push(input)
        return { success: true }
      },
      getMediaForOwner: async () => [],
      getDeviceName: async () => null,
      buildActions: (input) => built?.mintButtons(input) ?? Promise.resolve([]),
      publicUrlBase: async () => BASE,
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [],
    listAddonEventKinds: async () => [declared(snoozeKey)],
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
    mintActionUrl: async ({ id, expMs }) =>
      buildActionUrl({
        baseUrl: BASE,
        routePrefix: ROUTE_PREFIX,
        id,
        secret: SECRET,
        expMs,
      }),
  })
  built = center
  centers.push(center)
  await center.start({ evaluation: true })
  await center.buildProvider().createRule({
    caller: { userId: 'admin', isAdmin: true },
    rule: NcRuleInputSchema.parse({
      name: 'Nuovi episodi',
      delivery: 'system-event',
      conditions: {
        systemEvent: { kinds: ['addon-event'], addonEventKinds: [KIND_ID] },
      },
      targets: [{ targetId: 'target-1' }],
      media: { attach: 'none' },
      groupWithinSec: 0,
      throttle: { cooldownSec: 0, scope: 'rule' },
      snoozeOptions: [180, 1440],
    }),
  })
  const plane = new NcActionPlane({
    registry: center.actionTokenRegistry,
    secret: SECRET,
    logger: makeSilentLogger(),
    run: (grant) => center.runGrantedAction(grant),
  })

  const episode = (series: string, n: number) =>
    createEvent(
      EventCategory.AddonEvent,
      { type: 'addon', id: 'series-scraper', addonId: 'series-scraper' },
      {
        kind: 'new-episode',
        payload: { series, episode: n },
        label: declared(snoozeKey).label,
        noise: false,
      },
    )
  /** Deliver one event and wait until it either left or was silenced. */
  async function deliver(series: string, n: number): Promise<void> {
    center.onSystemEvent(episode(series, n))
    // The serialized evaluation chain and the outbox writes need a few turns.
    for (let i = 0; i < 40; i += 1) await new Promise<void>((r) => setImmediate(r))
    await center.drainNow()
  }
  async function tap(url: string): Promise<string> {
    const req = actionRequest(url.slice(BASE.length))
    const res = new CapturedResponse(req)
    await plane.handler(req, res)
    return res.body
  }
  return { center, sends, deliver, tap }
}

function snoozeButtons(sends: readonly NcSendInput[]) {
  return (sends.at(-1)?.notification.actions ?? []).filter((a) => a.id.startsWith('snooze-'))
}

describe('an addon event whose kind names its subject', () => {
  it('carries the subject windows first, then the whole-rule ones (planning#1096)', async () => {
    const h = await makeHarness('series')
    await h.deliver('Black Clover', 1)
    const buttons = snoozeButtons(h.sends)
    expect(buttons.map((b) => b.label)).toEqual([
      'Silence Black Clover 3 h',
      'Silence Black Clover 24 h',
      'Snooze 3 hours',
      'Snooze 24 hours',
    ])
    expect(new Set(buttons.map((b) => b.id)).size).toBe(4)
  })

  it('a whole-rule button silences every series of the rule', async () => {
    const h = await makeHarness('series')
    await h.deliver('Black Clover', 1)
    const rule = snoozeButtons(h.sends).find((b) => b.label === 'Snooze 3 hours')
    expect(await h.tap(rule?.url ?? '')).toContain('Silenced')
    const before = h.sends.length
    await h.deliver('One Piece', 1)
    expect(h.sends.length).toBe(before)
  })

  it('a non-owned target gets no snooze button at all', async () => {
    const h = await makeHarness('series', false)
    await h.deliver('Black Clover', 1)
    expect(h.sends.length).toBe(1)
    expect(snoozeButtons(h.sends)).toEqual([])
  })

  it('silences that series and NOT another series of the same rule', async () => {
    const h = await makeHarness('series')
    await h.deliver('Black Clover', 1)
    const button = snoozeButtons(h.sends)[0]
    expect(await h.tap(button?.url ?? '')).toContain('Silenced')

    const before = h.sends.length
    await h.deliver('Black Clover', 2)
    expect(h.sends.length).toBe(before)

    await h.deliver('One Piece', 1)
    expect(h.sends.length).toBe(before + 1)
    expect(snoozeButtons(h.sends)[0]?.label).toBe('Silence One Piece 3 h')
  })
})

describe('a long subject', () => {
  it('is cut in the label only; the tap still silences the full value', async () => {
    const h = await makeHarness('series')
    const long = 'A Very Long Series Title That Goes On And On'
    await h.deliver(long, 1)
    const button = snoozeButtons(h.sends)[0]
    expect(button?.label).toBe('Silence A Very Long Series Title… 3 h')
    await h.tap(button?.url ?? '')
    const before = h.sends.length
    await h.deliver(long, 2)
    expect(h.sends.length).toBe(before)
  })
})

describe('without a snoozeKey nothing changes', () => {
  it('keeps the whole-rule button', async () => {
    const h = await makeHarness(undefined)
    await h.deliver('Black Clover', 1)
    expect(snoozeButtons(h.sends).map((b) => b.label)).toEqual([
      'Snooze 3 hours',
      'Snooze 24 hours',
    ])
  })
})
