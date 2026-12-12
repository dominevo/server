/**
 * Both delete paths cancel the rule's pending rows (planning#1169), and a cancel that throws
 * never fails the delete.
 *
 * Disarm: remove the `cancelRuleDeliveries` call in `nc.deleteRule`, or the `cancelRule` call in
 * the provider's `deleteRule` -> the matching "cancel is called" case fails; drop the `.catch` on
 * either -> the matching "throws" case rejects.
 */
import { NcRuleInputSchema } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NotificationCenter } from '../index.js'
import { makeNcActionHandlers } from '../nc-actions.js'
import { ncRecordKinds } from '../record-kinds.js'
import { NcRuleAiStore } from '../rule-ai-store.js'
import { NcRuleStore } from '../rule-store.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const ADMIN = { userId: 'admin1', isAdmin: true }

function ruleInput() {
  return NcRuleInputSchema.parse({
    name: 'people',
    delivery: 'immediate',
    targets: [{ targetId: 'tgt-1' }],
    conditions: { classes: ['person'] },
  })
}

async function actionsHarness(cancel: (ruleId: string) => Promise<number>) {
  const world = makeNcRecords()
  const store = new NcRuleStore({
    kind: world.records.kind(ncRecordKinds.rules),
    logger: makeSilentLogger(),
    newId: () => 'r1',
  })
  await store.create(ruleInput(), 'admin1')
  const handlers = makeNcActionHandlers({
    ruleStore: store,
    ruleAiStore: new NcRuleAiStore({
      kind: world.records.kind(ncRecordKinds['rule-ai']),
      logger: makeSilentLogger(),
    }),
    logger: makeSilentLogger(),
    listCallerTargetIds: async () => ['tgt-1'],
    snooze: {
      list: () => [],
      create: async () => {
        throw new Error('unused')
      },
      cancel: async () => {},
    },
    cancelRuleDeliveries: cancel,
  })
  return { store, handlers }
}

describe('nc.deleteRule', () => {
  it('cancels the rule’s pending deliveries', async () => {
    const cancel = vi.fn(async () => 2)
    const h = await actionsHarness(cancel)
    await h.handlers['nc.deleteRule']({ ruleId: 'r1' }, ADMIN)
    expect(cancel).toHaveBeenCalledWith('r1')
    expect(h.store.get('r1')).toBeNull()
  })

  it('a cancel that throws still lets the delete succeed', async () => {
    const h = await actionsHarness(async () => {
      throw new Error('outbox down')
    })
    await expect(h.handlers['nc.deleteRule']({ ruleId: 'r1' }, ADMIN)).resolves.toEqual({
      success: true,
    })
    expect(h.store.get('r1')).toBeNull()
  })
})

describe('rules provider deleteRule', () => {
  let center: NotificationCenter | undefined
  afterEach(async () => {
    await center?.stop()
  })

  async function boot() {
    center = new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: makeNcRecords().records,
      logger: makeSilentLogger(),
      pruneWindows: async () => ({
        outboxMs: null,
        timelapseExportMs: null,
        artifactShelfMs: null,
        summaryMosaicMs: null,
      }),
      dispatcher: {
        listTargets: async () => [
          { id: 'tgt-1', addonId: 'notifiers', name: 'phone', kind: 'ntfy', enabled: true },
        ],
        send: async () => ({ success: true }),
        getMediaForOwner: async () => [],
        getDeviceName: async () => 'Driveway',
      },
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      now: () => 100_000,
      drainIntervalMs: 3_600_000,
      ruleReloadIntervalMs: 3_600_000,
    })
    await center.start({ evaluation: false })
    const provider = center.buildProvider()
    const { rule } = await provider.createRule({ rule: ruleInput(), caller: ADMIN })
    return { center, provider, rule }
  }

  it('cancels the rule’s pending deliveries', async () => {
    const h = await boot()
    const cancel = vi.spyOn(h.center['outbox'], 'cancelRule')
    await h.provider.deleteRule({ ruleId: h.rule.id })
    expect(cancel).toHaveBeenCalledWith(h.rule.id)
  })

  it('a cancel that throws still lets the delete succeed', async () => {
    const h = await boot()
    vi.spyOn(h.center['outbox'], 'cancelRule').mockRejectedValue(new Error('outbox down'))
    await expect(h.provider.deleteRule({ ruleId: h.rule.id })).resolves.toEqual({ success: true })
    expect((await h.provider.getRule({ ruleId: h.rule.id })).rule).toBeNull()
  })
})
