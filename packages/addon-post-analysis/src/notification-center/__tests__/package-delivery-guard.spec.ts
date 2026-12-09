/**
 * planning#1059: the hub refuses the class `package` on an immediate / track-end
 * rule (a parcel is a `package-event` rule), on create and on update, and a rule
 * ALREADY STORED that way keeps loading, with one warning per rule.
 */
import { NcRuleInputSchema } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import {
  makeLogRecorder,
  makeSilentLogger,
} from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NotificationCenter } from '../index.js'
import { NcPackageDeliveryRefusal } from '../package-delivery-guard.js'
import { ncRecordKinds } from '../record-kinds.js'
import { NcRuleStore } from '../rule-store.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const centers: NotificationCenter[] = []
afterEach(async () => {
  await Promise.all(centers.splice(0).map((c) => c.stop()))
})

async function makeCenter(): Promise<NotificationCenter> {
  const world = makeNcRecords()
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: async () => ({
      outboxMs: null,
      timelapseExportMs: null,
      artifactShelfMs: null,
      summaryMosaicMs: null,
    }),
    dispatcher: {
      listTargets: async () => [
        { id: 'target-1', addonId: 'notifiers', name: 'phone', kind: 'zentik', enabled: true },
      ],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => null,
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [],
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
  })
  centers.push(center)
  await center.start({ evaluation: false })
  return center
}

const ADMIN = { userId: 'admin', isAdmin: true }

function input(delivery: 'immediate' | 'track-end', classes: string[]) {
  return NcRuleInputSchema.parse({
    name: 'Parcel',
    delivery,
    conditions: { classes },
    targets: [{ targetId: 'target-1' }],
  })
}

describe('a parcel class on a track delivery is refused', () => {
  it('create: refused, names package-event, stores nothing', async () => {
    const provider = (await makeCenter()).buildProvider()
    const attempt = provider.createRule({ caller: ADMIN, rule: input('immediate', ['package']) })
    await expect(attempt).rejects.toThrow(NcPackageDeliveryRefusal)
    await expect(attempt).rejects.toThrow(/package-event/)
    expect((await provider.listRules({})).rules).toHaveLength(0)
  })

  it('create: track-end is refused too', async () => {
    const provider = (await makeCenter()).buildProvider()
    await expect(
      provider.createRule({ caller: ADMIN, rule: input('track-end', ['package']) }),
    ).rejects.toThrow(NcPackageDeliveryRefusal)
  })

  it('update: adding the class is refused', async () => {
    const provider = (await makeCenter()).buildProvider()
    const { rule } = await provider.createRule({
      caller: ADMIN,
      rule: input('immediate', ['person']),
    })
    await expect(
      provider.updateRule({
        caller: ADMIN,
        ruleId: rule.id,
        patch: { conditions: { classes: ['package'] } },
      }),
    ).rejects.toThrow(NcPackageDeliveryRefusal)
  })

  it('a person rule is untouched', async () => {
    const provider = (await makeCenter()).buildProvider()
    await provider.createRule({ caller: ADMIN, rule: input('immediate', ['person']) })
    expect((await provider.listRules({})).rules).toHaveLength(1)
  })
})

describe('a stored rule of that shape still loads', () => {
  it('keeps it, warns once per rule across reloads', async () => {
    const world = makeNcRecords()
    const writer = new NcRuleStore({
      kind: world.records.kind(ncRecordKinds.rules),
      logger: makeSilentLogger(),
      newId: () => 'old-1',
    })
    await writer.create(input('immediate', ['package']), 'admin')

    const rec = makeLogRecorder()
    const reader = new NcRuleStore({
      kind: world.records.kind(ncRecordKinds.rules),
      logger: rec.logger,
    })
    await reader.load()
    await reader.load()
    expect(reader.get('old-1')?.conditions.classes).toEqual(['package'])
    const warns = rec.entries.filter((e) => e.level === 'warn')
    expect(warns).toHaveLength(1)
    expect(warns[0]?.extras?.meta).toMatchObject({ ruleId: 'old-1' })
  })
})
