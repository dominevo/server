/**
 * The device reports behind the REAL front door (`app-rules`): what a save keeps, what a delivered
 * window does to it, and what a person cannot do (planning#1504).
 */
import type { CapCaller, InMemoryRecords, NotificationTargetRef } from '@dominevo/types'
import { RuleKindSchema, SourceRuleSchema } from '@dominevo/types/notification-source'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppRulesProvider } from '../../../../../system/src/builtins/app-rules/app-rules-service.js'
import {
  makeSilentLogger,
  mergeSilentLogger,
} from '../../../pipeline-analytics/__tests__/test-helpers.js'
import { queuedResult } from '../../__tests__/enqueue-fixtures.js'
import { makeNcRecords, ncTable } from '../../__tests__/support/nc-test-deps.js'
import type { NcReadDeviceBindings } from '../../alerts/battery-cap-census.js'
import { counterResult, fakeHistory } from '../../device-report/__tests__/history-fake.js'
import { NcDeviceReportProducer } from '../../device-report/device-report-producer.js'
import { NcDeviceReportStore } from '../../device-report/device-report-store.js'
import { ncRecordKinds } from '../../record-kinds.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { createNcRuleSource } from '../rule-source.js'

const ADMIN: CapCaller = { userId: 'root', isAdmin: true }
const ANNA: CapCaller = { userId: 'anna', isAdmin: false, features: [] }
const BOB: CapCaller = { userId: 'bob', isAdmin: false, features: [] }
const ADDON = 'pipeline-analytics'
const KIND = 'device-report-rules'
const WINDOW_END = Date.UTC(2026, 11, 10, 20, 5) // 21:05 Europe/Berlin (CET)
const NOW = WINDOW_END + 60_000

const target = (id: string, ownerUserId?: string): NotificationTargetRef => ({
  id,
  name: id,
  kind: 'push',
  addonId: 'notifiers',
  enabled: true,
  ...(ownerUserId !== undefined ? { ownerUserId } : {}),
})
const TARGETS = [target('hall'), target('kitchen'), target('anna-phone', 'anna')]

/** Every field a stored rule can have, and one this version does not know. */
const STORED = {
  name: 'Energy',
  enabled: true,
  schedule: {
    windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 1260, endMinute: 1265 }],
    timezone: 'Europe/Berlin',
  },
  deviceId: 42,
  cap: 'energy-system',
  preset: 'energy-summary',
  windowHours: 48,
  attachChart: false,
  targets: [{ targetId: 'hall', params: { sound: 'bell' } }, { targetId: 'kitchen' }],
  template: { title: 'T {{device}}', body: 'B {{summary}}' },
  priority: 4,
  tags: ['Energy'],
  tagIds: ['tag-1'],
  targetOverrides: { hall: { priority: 5 } },
  fromLater: { a: 1 },
  createdBy: 'first-admin',
  createdAt: 1_000,
  updatedAt: 2_000,
  generatedAt: WINDOW_END - 86_400_000,
}

let world: InMemoryRecords
let store: NcDeviceReportStore
let door: ReturnType<typeof createAppRulesProvider>
let source: ReturnType<typeof createNcRuleSource>
let energyDevices: number[]
let bindingsFail: boolean
let seenBy: Record<number, string[]>
const info = vi.fn()

const readDeviceBindings: NcReadDeviceBindings = async (deviceId) => {
  if (bindingsFail) throw new Error('hub busy')
  const capName = energyDevices.includes(deviceId) ? 'energy-system' : 'battery'
  return {
    entries: [{ capName, providerAddonId: 'p', providerNodeId: 'hub', nativeAddonId: 'p' }],
  }
}

async function start(rows: Record<string, Record<string, unknown>>): Promise<void> {
  world = makeNcRecords()
  for (const [id, data] of Object.entries(rows)) world.seed(KIND, { id, data })
  store = new NcDeviceReportStore({
    kind: world.records.kind(ncRecordKinds['device-report-rules']),
    logger: makeSilentLogger(),
    now: () => NOW,
    newId: () => 'new-1',
  })
  await store.load()
  source = createNcRuleSource({
    deviceReports: store,
    readDeviceBindings,
    deviceName: (deviceId) => (deviceId === 42 ? 'Inverter' : undefined),
    logger: mergeSilentLogger({ info }),
  })
  door = createAppRulesProvider({
    logger: makeSilentLogger(),
    sources: async () => [{ addonId: ADDON, provider: source }],
    targets: async () => ({ targets: TARGETS, unreadable: [], silent: [] }),
    users: async () => [
      { id: 'root', name: 'Root', isAdmin: true },
      { id: 'anna', name: 'Anna', isAdmin: false },
    ],
    whoSeesDevice: async (deviceId, userIds) =>
      userIds.filter((id) => (seenBy[deviceId] ?? []).includes(id)),
  })
}

const row = (id = 'dr-1'): Record<string, unknown> | undefined => ncTable(world, KIND).get(id)
const listed = async (caller: CapCaller) => (await door.list({ caller })).rules

beforeEach(async () => {
  info.mockClear()
  energyDevices = [42, 43]
  bindingsFail = false
  seenBy = { 42: ['anna'], 43: ['anna', 'bob'] }
  await start({ 'dr-1': STORED })
})

function save(caller: CapCaller, config: Record<string, unknown>, over: { id?: string } = {}) {
  return door.save({
    caller,
    addonId: ADDON,
    kindId: 'device-report-everyone',
    name: 'Energy',
    enabled: true,
    config,
    ...(over.id !== undefined ? { id: over.id } : {}),
  })
}

describe('the kinds', () => {
  it('one for a person, only edited, and one an administrator makes for everyone', async () => {
    for (const locale of ['en', 'it'] as const) {
      const kinds = await source.listKinds({ locale })
      for (const kind of kinds) expect(RuleKindSchema.safeParse(kind).error).toBeUndefined()
      expect(kinds.map((k) => [k.kindId, k.level, k.canCreate, k.houseRules])).toEqual([
        ['device-report', 'personal', false, undefined],
        ['device-report-everyone', 'admin', true, 'readable'],
      ])
    }
  })

  it('are offered to an administrator without a kind being left out as unreadable', async () => {
    const { sources } = await door.listSources({ caller: ADMIN })
    expect(sources.map((s) => [s.status, s.kinds.length])).toEqual([['ok', 2]])
  })
})

describe('a stored rule', () => {
  it('keeps its id, recipients, times and last window in the list', async () => {
    const [rule] = await listed(ADMIN)
    expect(SourceRuleSchema.safeParse(rule).error).toBeUndefined()
    expect(rule).toMatchObject({
      id: 'dr-1',
      kindId: 'device-report-everyone',
      ownerUserId: null,
      targets: { kind: 'ids', ids: ['hall', 'kitchen'] },
      lastSentAt: STORED.generatedAt,
      createdAt: 1_000,
      updatedAt: 2_000,
      rev: 2_000,
      summary: 'Inverter · 21:05 · last 48 hours · own settings for 1 destination',
    })
  })

  it('comes back whole from a save that changes nothing, the unknown key included', async () => {
    const [rule] = await listed(ADMIN)
    if (rule === undefined) throw new Error('no rule')
    for (const config of [{}, rule.config]) {
      expect((await save(ADMIN, config, { id: 'dr-1' })).status).toBe('saved')
      const { updatedAt, ...stored } = row() ?? {}
      const { updatedAt: _before, ...before } = STORED
      expect(stored).toEqual(before)
      expect(updatedAt).toBeGreaterThan(2_000)
    }
  })

  it('takes every setting of the form, and clears a text', async () => {
    const config = {
      deviceId: '43',
      windowHours: 24,
      attachChart: true,
      priority: 2,
      schedule: { windows: [{ days: [1], startMinute: 479, endMinute: 480 }] },
      targetIds: ['kitchen'],
      templateTitle: 'New',
      templateBody: null,
    }
    expect((await save(ADMIN, config, { id: 'dr-1' })).status).toBe('saved')
    expect(row()).toMatchObject({
      deviceId: 43,
      windowHours: 24,
      attachChart: true,
      priority: 2,
      schedule: config.schedule,
      targets: [{ targetId: 'kitchen' }],
      template: { title: 'New' },
      fromLater: { a: 1 },
    })
    // What was kept for the destination that left goes with it.
    expect(row()?.['targetOverrides']).toBeUndefined()
    expect(row()?.['template']).toEqual({ title: 'New' })
    expect(info).toHaveBeenCalledWith(
      'device-report rule updated',
      expect.objectContaining({ tags: { deviceId: 43 } }),
    )
  })

  it('a config cannot write what is not a setting', async () => {
    await save(ADMIN, { generatedAt: 5, createdBy: 'x', ownerUserId: 'anna' }, { id: 'dr-1' })
    expect(row()).toMatchObject({
      generatedAt: STORED.generatedAt,
      createdBy: 'first-admin',
      createdAt: 1_000,
    })
    expect(row()).not.toHaveProperty('ownerUserId')
  })
})

describe('a delivered window', () => {
  function producer(enqueue: ReturnType<typeof vi.fn>) {
    return new NcDeviceReportProducer({
      store,
      outbox: { enqueue: async (batch) => (enqueue(batch), queuedResult(1)) },
      history: fakeHistory({ 'solar.energyKwh': counterResult([1, 2]) }),
      texts: new NcTextCatalog({ language: 'en' }),
      deviceName: () => 'Inverter',
      logger: makeSilentLogger(),
      now: () => NOW,
    })
  }

  it('is kept in front as chosen, beside its settings, by a save that does not name it too (planning#1636)', async () => {
    expect((await listed(ADMIN))[0]).not.toHaveProperty('delivery')
    await door.save({
      caller: ADMIN,
      addonId: ADDON,
      kindId: 'device-report-everyone',
      id: 'dr-1',
      name: 'Energy',
      enabled: true,
      config: {},
      delivery: { keepInFrontMin: 5 },
    })
    await save(ADMIN, { windowHours: 12 }, { id: 'dr-1' })
    const [rule] = await listed(ADMIN)
    expect(rule?.delivery).toEqual({ keepInFrontMin: 5 })
    expect(rule?.config).not.toHaveProperty('delivery')
    const enqueue = vi.fn()
    await producer(enqueue).tick()
    expect(enqueue.mock.calls[0]?.[0]?.[0]?.payload.keepInFront).toEqual({ minutes: 5 })
  })

  it('is not sent again after a save through the door', async () => {
    const enqueue = vi.fn()
    const report = producer(enqueue)
    expect((await report.tick()).sent).toBe(1)
    await save(ADMIN, { windowHours: 12 }, { id: 'dr-1' })
    await door.setEnabled({ caller: ADMIN, addonId: ADDON, id: 'dr-1', enabled: false })
    await door.setEnabled({ caller: ADMIN, addonId: ADDON, id: 'dr-1', enabled: true })
    expect(row()).toMatchObject({ generatedAt: WINDOW_END, windowHours: 12 })
    expect(await report.tick()).toMatchObject({ sent: 0, skipped: 1 })
    expect(enqueue).toHaveBeenCalledTimes(1)
  })

  it('does not turn an open editor into a conflict; somebody else’s save does', async () => {
    const [open] = await listed(ADMIN)
    if (open === undefined) throw new Error('no rule')
    await store.markGenerated('dr-1', WINDOW_END)
    const input = {
      caller: ADMIN,
      addonId: ADDON,
      kindId: open.kindId,
      id: open.id,
      ifRev: open.rev,
      name: 'Mine',
      enabled: true,
      config: {},
    }
    expect((await door.save(input)).status).toBe('saved')
    expect(row()?.['generatedAt']).toBe(WINDOW_END)
    expect((await door.save({ ...input, name: 'Theirs' })).status).toBe('conflict')
    expect(row()?.['name']).toBe('Mine')
  })
})

describe('the device', () => {
  const config = {
    deviceId: '42',
    targetIds: ['hall'],
    schedule: STORED.schedule,
    windowHours: 24,
  }

  it('must have an energy system when a rule is made', async () => {
    const made = await save(ADMIN, { ...config, generatedAt: NOW + 1, ownerUserId: 'anna' })
    expect(made).toMatchObject({ status: 'saved', rule: { id: 'new-1', ownerUserId: null } })
    expect(row('new-1')).toMatchObject({
      deviceId: 42,
      cap: 'energy-system',
      createdBy: 'app-rules',
    })
    expect(row('new-1')).not.toHaveProperty('generatedAt')
    expect(await save(ADMIN, { ...config, deviceId: '7' })).toEqual({
      status: 'invalid',
      issues: [{ path: 'deviceId', message: 'This device has no energy system.' }],
    })
  })

  it('that cannot be checked is refused as that, and nothing is stored', async () => {
    bindingsFail = true
    const answer = await save(ADMIN, { deviceId: '43' }, { id: 'dr-1' })
    expect(answer).toMatchObject({ status: 'invalid', issues: [{ path: 'deviceId' }] })
    expect(JSON.stringify(answer)).toContain('Could not check')
    expect(row()?.['deviceId']).toBe(42)
    // An edit that leaves the device alone asks nothing.
    expect((await save(ADMIN, { priority: 1 }, { id: 'dr-1' })).status).toBe('saved')
  })
})

describe('what is missing', () => {
  it('is said per field of the form, in the asked language', async () => {
    const answer = await door.save({
      caller: ADMIN,
      addonId: ADDON,
      kindId: 'device-report-everyone',
      name: ' ',
      enabled: true,
      config: { deviceId: '', targetIds: [], schedule: STORED.schedule, windowHours: 0 },
      locale: 'it',
    })
    if (answer.status !== 'invalid') throw new Error(answer.status)
    const said = Object.fromEntries(answer.issues.map((issue) => [issue.path, issue.message]))
    expect(Object.keys(said).toSorted()).toEqual(['deviceId', 'name', 'targetIds', 'windowHours'])
    expect(said).toMatchObject({
      name: 'Dai un nome alla regola.',
      deviceId: 'Scegli il dispositivo energia.',
      targetIds: 'Scegli almeno una destinazione.',
    })
  })
})

describe('a person', () => {
  const OWN = { ...STORED, ownerUserId: 'anna', targets: [{ targetId: 'anna-phone' }] }
  const own = (config: Record<string, unknown>) =>
    door.save({
      caller: ANNA,
      addonId: ADDON,
      kindId: 'device-report',
      id: 'dr-anna',
      name: 'Energy',
      enabled: true,
      config,
    })

  beforeEach(async () => {
    await start({ 'dr-1': STORED, 'dr-anna': OWN })
  })

  it('reads the report for everyone when they see its device, without where it goes', async () => {
    const rule = (await listed(ANNA)).find((r) => r.id === 'dr-1')
    expect(rule).toMatchObject({ readOnly: true, targets: { kind: 'not-shown' } })
    expect(JSON.stringify(rule)).not.toContain('hall')
    expect(await listed(BOB)).toEqual([])
  })

  it('cannot change, switch or delete the report for everyone', async () => {
    const before = row()
    const id = { caller: ANNA, addonId: ADDON, id: 'dr-1' }
    expect(await save(ANNA, { priority: 1 }, { id: 'dr-1' })).toMatchObject({ code: 'read-only' })
    expect(await door.setEnabled({ ...id, enabled: false })).toMatchObject({ code: 'read-only' })
    expect(await door.delete(id)).toMatchObject({ code: 'read-only' })
    expect(row()).toEqual(before)
  })

  it('cannot make one of either kind', async () => {
    const config = { deviceId: '42', targetIds: ['anna-phone'], schedule: STORED.schedule }
    for (const kindId of ['device-report', 'device-report-everyone']) {
      const input = { caller: ANNA, addonId: ADDON, kindId, name: 'x', enabled: true, config }
      expect((await door.save(input)).status).toBe('refused')
    }
    // Neither by a front door that forgot to ask.
    const asked = { kindId: 'device-report', ownerUserId: 'anna', name: 'x', enabled: true, config }
    expect(await source.saveRule(asked)).toMatchObject({ code: 'cannot-create' })
    expect([...ncTable(world, KIND).keys()].toSorted()).toEqual(['dr-1', 'dr-anna'])
  })

  it('changes their own report, but not its device or its tags', async () => {
    expect((await own({ windowHours: 12 })).status).toBe('saved')
    expect(row('dr-anna')).toMatchObject({ windowHours: 12, ownerUserId: 'anna' })
    const before = row('dr-anna')
    for (const config of [
      { deviceId: '43' },
      { tags: ['Mine'], tagIds: null },
      { tags: null, tagIds: null },
      { tagIds: ['tag-2'] },
    ]) {
      expect(await own(config)).toMatchObject({ status: 'refused', code: 'admin-only' })
    }
    expect(row('dr-anna')).toEqual(before)
  })

  it('has no way to a rule that is somebody else’s', async () => {
    const asked = { name: 'x', enabled: true, config: {}, ownerUserId: 'bob' }
    expect(await source.saveRule({ ...asked, kindId: 'device-report', id: 'dr-anna' })).toEqual({
      status: 'not-found',
    })
    const everyone = { ...asked, kindId: 'device-report-everyone', id: 'dr-1' }
    expect(await source.saveRule(everyone)).toEqual({ status: 'not-found' })
  })

  it('who is deleted leaves no report behind', async () => {
    await source.removeUser({ userId: 'anna' })
    expect([...ncTable(world, KIND).keys()]).toEqual(['dr-1'])
  })
})

describe('what cannot be read', () => {
  it('rows never read are an error, not "no rules"', async () => {
    const unread = createNcRuleSource({
      deviceReports: new NcDeviceReportStore({
        kind: world.records.kind(ncRecordKinds['device-report-rules']),
        logger: makeSilentLogger(),
      }),
      readDeviceBindings,
      deviceName: () => undefined,
      logger: makeSilentLogger(),
    })
    await expect(unread.listRules({})).rejects.toThrow('not been read')
  })

  it('a broken row is named', async () => {
    await start({ 'dr-1': STORED, bad: { ...STORED, windowHours: 0 } })
    const { sources } = await door.list({ caller: ADMIN })
    expect(sources).toMatchObject([{ status: 'partial', skippedIds: ['bad'] }])
  })
})
