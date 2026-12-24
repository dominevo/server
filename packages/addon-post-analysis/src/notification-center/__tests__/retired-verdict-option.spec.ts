/**
 * The retired "Ask me to confirm" rule option (planning#1499): what is left of it.
 *
 * A stored rule that still carries the key, and an older app that still sends it, keep working with
 * the key dropped; the notification carries every other button as before; and a tap on a Correct /
 * Wrong button delivered before the update is answered in the hub's language and changes nothing.
 */
import type { ServerResponse } from 'node:http'
import { NcRuleInputSchema, NcRuleUpdateInputSchema } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTestObjectEvent } from '../../__tests__/support/events.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcActionPlane } from '../action-plane.js'
import { buildActionUrl, type NcActionGrant } from '../action-token.js'
import type { NcSendInput, NcTargetRef } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import { ncRecordKinds } from '../record-kinds.js'
import { REVIEW_SET_TTL_MS } from '../review-set.js'
import { NcRuleStore } from '../rule-store.js'
import { NcTextCatalog } from '../text-catalog.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort, ncTable } from './support/nc-test-deps.js'

const BASE = 'https://dominevo.example.top'
const ROUTE_PREFIX = '/addon/pipeline-analytics/nc-action'
const SECRET = 'per-install-secret'
const T0 = 1_800_000_000_000
const DAY_MS = 24 * 3600_000
const ADMIN = { userId: 'admin-1', isAdmin: true }

const centers: NotificationCenter[] = []
afterEach(() => {
  for (const center of centers.splice(0)) center.stop()
})

/** What an app from before the removal sends. */
const OLD_APP_RULE = {
  name: 'person at gate',
  delivery: 'immediate',
  targets: [{ targetId: 'target-1' }],
  conditions: { classes: ['person'] },
  throttle: { cooldownSec: 0, scope: 'rule-device' },
  snoozeOptions: [15, 60],
  media: { attach: 'none' },
  askVerdict: true,
}

async function makeCenter(world = makeNcRecords(), now: () => number = () => T0) {
  const targets: readonly NcTargetRef[] = [
    {
      id: 'target-1',
      addonId: 'notifiers',
      name: 'phone',
      kind: 'ntfy',
      enabled: true,
      maxActions: 5,
      ownerUserId: 'alice',
    },
  ]
  const sends: NcSendInput[] = []
  const markTrackForRetrain = vi.fn(async () => ({ ok: true as const }))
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
    now,
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
    mintActionUrl: async ({ id, expMs }) =>
      buildActionUrl({ baseUrl: BASE, routePrefix: ROUTE_PREFIX, id, secret: SECRET, expMs }),
    markTrackForRetrain,
  })
  built = center
  centers.push(center)
  await center.start({ evaluation: true })
  return { center, world, sends, markTrackForRetrain }
}

describe('a rule that still carries askVerdict', () => {
  it('loads from its stored row, with the key dropped and everything else intact', async () => {
    const world = makeNcRecords()
    const { name, conditions, targets } = OLD_APP_RULE
    world.seed('rules', {
      id: 'r1',
      data: {
        ...OLD_APP_RULE,
        enabled: true,
        createdBy: 'admin-1',
        createdAt: 1,
        updatedAt: 1,
        disabledTargetIds: [],
      },
    })
    const store = new NcRuleStore({
      kind: world.records.kind(ncRecordKinds.rules),
      logger: makeSilentLogger(),
      now: () => T0,
    })
    await store.load()
    const rule = store.get('r1')
    expect(rule).toMatchObject({ name, enabled: true, conditions, targets })
    expect(rule).not.toHaveProperty('askVerdict')
  })

  it('is accepted from an older app on create and on update, and the key is not stored', async () => {
    const { center, world } = await makeCenter()
    const provider = center.buildProvider()
    const { rule } = await provider.createRule({
      caller: ADMIN,
      rule: NcRuleInputSchema.parse(OLD_APP_RULE),
    })
    expect(ncTable(world, 'rules').get(rule.id)).not.toHaveProperty('askVerdict')
    await provider.updateRule({
      caller: ADMIN,
      ...NcRuleUpdateInputSchema.parse({
        ruleId: rule.id,
        patch: { name: 'renamed', askVerdict: true },
      }),
    })
    const stored = ncTable(world, 'rules').get(rule.id)
    expect(stored).toMatchObject({ name: 'renamed' })
    expect(stored).not.toHaveProperty('askVerdict')
  })

  it('still notifies, with its other buttons in their order and no Correct / Wrong', async () => {
    const { center, world, sends } = await makeCenter()
    await center.buildProvider().createRule({
      caller: ADMIN,
      rule: NcRuleInputSchema.parse(OLD_APP_RULE),
    })
    center.onObjectEventPersisted(
      makeTestObjectEvent({ trackId: 'trk-1', deviceId: 101, timestamp: T0, zones: [] }),
    )
    await vi.waitFor(() => expect(ncTable(world, 'outbox').size).toBeGreaterThan(0))
    await center.drainNow()
    expect(sends).toHaveLength(1)
    const labels = (sends[0]?.notification.actions ?? []).map((a) => a.label)
    expect(labels).toHaveLength(2)
    expect(labels[0]).toContain('15')
    expect(labels.join(' ')).not.toMatch(/correct|wrong/i)
  })
})

describe('the hold on a track a notification reported (#315)', () => {
  it('lasts as long as the review set of that notification, no more and no less', async () => {
    let clock = T0
    const { center } = await makeCenter(makeNcRecords(), () => clock)
    await center.buildProvider().createRule({
      caller: ADMIN,
      rule: NcRuleInputSchema.parse(OLD_APP_RULE),
    })
    center.onObjectEventPersisted(
      makeTestObjectEvent({ trackId: 'trk-1', deviceId: 101, timestamp: T0, zones: [] }),
    )
    await vi.waitFor(async () =>
      expect(await center.holdsDeliveredNotification(101, 'trk-1')).toBe(true),
    )
    await center.drainNow()
    clock = T0 + REVIEW_SET_TTL_MS - 1
    expect(await center.holdsDeliveredNotification(101, 'trk-1')).toBe(true)
    clock = T0 + REVIEW_SET_TTL_MS + 1
    expect(await center.holdsDeliveredNotification(101, 'trk-1')).toBe(false)
  })
})

describe('a tap on a Correct / Wrong button delivered before the update', () => {
  /** The link as it was signed then; the registry of the updated process never minted it. */
  function oldButton(ageMs: number): string {
    return buildActionUrl({
      baseUrl: BASE,
      routePrefix: ROUTE_PREFIX,
      id: 'old-verdict-token',
      secret: SECRET,
      expMs: T0 - ageMs + DAY_MS,
    }).slice(BASE.length)
  }

  async function tap(url: string, method: 'GET' | 'POST', language: 'en' | 'it') {
    const { center, world, markTrackForRetrain } = await makeCenter()
    const before = JSON.stringify([...ncTable(world, 'detection-verdicts')])
    const run = vi.fn(async (grant: NcActionGrant) => center.runGrantedAction(grant))
    const plane = new NcActionPlane({
      registry: center.actionTokenRegistry,
      secret: SECRET,
      logger: makeSilentLogger(),
      run,
      texts: new NcTextCatalog({ language }),
      now: () => T0,
    })
    const answer = { status: 0, body: '' }
    const res = {
      writeHead: (status: number) => {
        answer.status = status
      },
      end: (chunk: string) => {
        answer.body = chunk
      },
    }
    // The handler uses only writeHead/end. Documented type boundary.
    await plane.handler({ url, method } as never, res as unknown as ServerResponse)
    expect(run).not.toHaveBeenCalled()
    expect(markTrackForRetrain).not.toHaveBeenCalled()
    expect(JSON.stringify([...ncTable(world, 'detection-verdicts')])).toBe(before)
    return answer
  }

  for (const method of ['GET', 'POST'] as const) {
    it(`says so politely on a ${method}, in the hub's language`, async () => {
      const it_ = await tap(oldButton(60_000), method, 'it')
      expect(it_.status).toBe(200)
      expect(it_.body).toContain('Questo pulsante non è più disponibile.')
      const en = await tap(oldButton(60_000), method, 'en')
      expect(en.status).toBe(200)
      expect(en.body).toContain('This button is no longer available.')
    })

    it(`answers an expired link on a ${method} in the hub's language, without a 500`, async () => {
      const answer = await tap(oldButton(DAY_MS + 60_000), method, 'it')
      expect(answer.status).toBe(404)
      expect(answer.body).toContain('Questo link non è valido.')
    })
  }
})
