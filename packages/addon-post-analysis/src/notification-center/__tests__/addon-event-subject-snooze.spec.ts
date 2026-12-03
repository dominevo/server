/**
 * "Silence only the series of this notification" (planning#907).
 *
 * The chain is the real one: a raw `addon.event` bus event → intake → outbox
 * row → drain → minted snooze button → the real `NcActionPlane` over the minted
 * URL → a payload-filtered window that gates the NEXT events of the same rule.
 * The addon names the subject on its kind (`snoozeKey`); no operator setting.
 */

import type { ServerResponse } from 'node:http'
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

function fakeRes(): { res: ServerResponse; body: () => string } {
  let body = ''
  const res = {
    writeHead: () => undefined,
    end: (chunk: string) => {
      body = chunk
    },
  }
  // The handler uses only writeHead/end — the type boundary `action-plane.spec.ts` takes.
  return { res: res as unknown as ServerResponse, body: () => body }
}

const centers: NotificationCenter[] = []
afterEach(async () => {
  await Promise.all(centers.map((c) => c.stop()))
  centers.length = 0
})

async function makeHarness(snoozeKey: string | undefined) {
  const world = makeNcRecords()
  const targets: readonly NcTargetRef[] = [
    {
      id: 'target-1',
      addonId: 'notifiers',
      name: 'phone',
      kind: 'zentik',
      enabled: true,
      ownerUserId: 'alice',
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
      snoozeOptions: [60],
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
    const { res, body } = fakeRes()
    await plane.handler({ url: url.slice(BASE.length), method: 'POST' } as never, res)
    return body()
  }
  return { center, sends, deliver, tap }
}

function snoozeButtons(sends: readonly NcSendInput[]) {
  return (sends.at(-1)?.notification.actions ?? []).filter((a) => a.id.startsWith('snooze-'))
}

describe('an addon event whose kind names its subject', () => {
  it('carries ONE subject-named snooze button per duration, replacing the whole-rule one', async () => {
    const h = await makeHarness('series')
    await h.deliver('Black Clover', 1)
    const buttons = snoozeButtons(h.sends)
    expect(buttons.map((b) => b.label)).toEqual(['Silence Black Clover 1 h'])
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
    expect(snoozeButtons(h.sends)[0]?.label).toBe('Silence One Piece 1 h')
  })
})

describe('without a snoozeKey nothing changes', () => {
  it('keeps the whole-rule button', async () => {
    const h = await makeHarness(undefined)
    await h.deliver('Black Clover', 1)
    expect(snoozeButtons(h.sends).map((b) => b.label)).toEqual(['Snooze 1 hour'])
  })
})
