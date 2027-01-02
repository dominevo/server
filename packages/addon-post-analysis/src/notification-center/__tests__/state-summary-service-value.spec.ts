/**
 * The scheduled summary of a rule with a `serviceValue` gate, through the real centre
 * (planning#1662, D1301): the value decides when the summary is sent, once for the whole of it.
 */
import {
  DeviceType,
  type NcRule,
  type NcRuleInput,
  type NcServiceValueCondition,
  scheduleForSendTimes,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeLogRecorder } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcRecords, ncTable } from './support/nc-test-deps.js'
import {
  ANNA,
  COVE,
  HIGH,
  HOUR_MS,
  openTidesCenter,
  ROOT,
  ruleInput,
  T0,
  tides,
  type World,
} from './support/tides-world.js'

/** `T0` is 08:00 UTC, when the summary is due. */
const AT_T0 = scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 8 * 60 }], 'UTC')
const SKIP: NcServiceValueCondition = { ...HIGH, whenUnknown: 'skip' }
const NOTIFY: NcServiceValueCondition = { ...HIGH, whenUnknown: 'notify' }

let world: World
let log: ReturnType<typeof makeLogRecorder>
let stored: ReturnType<typeof makeNcRecords>
let opened: Awaited<ReturnType<typeof openTidesCenter>>

beforeEach(async () => {
  world = tides()
  world.now = T0 - 3 * HOUR_MS
  log = makeLogRecorder()
  stored = makeNcRecords()
  opened = await openTidesCenter(world, {
    logger: log.logger,
    stored,
    over: {
      ruleReloadIntervalMs: 20,
      listDeviceIdentities: async () => [
        { deviceId: 1, type: DeviceType.Sensor, name: 'Buoy', isCamera: false },
        { deviceId: 2, type: DeviceType.Sensor, name: 'Pier', isCamera: false },
      ],
      readNodeDirectory: async () => ({
        nodes: [{ id: 'hub', name: 'hub', isHub: true, isOnline: true }],
        complete: true,
      }),
      readDeviceAlertSettings: () => ({
        batteryLowPercent: 20,
        renotifyMinutes: 0,
        notifyRecovery: true,
      }),
    },
  })
  await opened.made.whenHydrated()
})
afterEach(async () => {
  await opened.made.stop()
})

function summaryInput(gate?: NcServiceValueCondition, over: Partial<NcRuleInput> = {}) {
  return ruleInput(undefined, {
    name: 'Batteries',
    delivery: 'system-event',
    conditions: {
      systemEvent: { kinds: ['device-battery-low'] },
      ...(gate === undefined ? {} : { serviceValue: gate }),
    },
    systemEventDelivery: { mode: 'summary', schedule: AT_T0 },
    ...over,
  })
}

const houseRule = async (gate?: NcServiceValueCondition): Promise<NcRule> =>
  (await opened.provider.createRule({ caller: ROOT, rule: summaryInput(gate) })).rule
const annasRule = async (): Promise<NcRule> =>
  (
    await opened.viewer['nc.createRule'](
      { rule: summaryInput({ ...COVE, whenUnknown: 'skip' }, { name: 'Annas' }) },
      ANNA,
    )
  ).rule

/** Two low batteries: a summary with more than one item. */
async function twoLow(): Promise<void> {
  for (const deviceId of [1, 2]) {
    opened.made.onSystemEvent({
      id: `battery-${String(deviceId)}`,
      timestamp: new Date(world.now),
      source: { type: 'device', id: deviceId },
      category: 'device.state-changed',
      data: { deviceId, capName: 'battery', slice: { level: 4, lastUpdated: 5_000 } },
    })
  }
  const { rule } = await opened.provider.createRule({
    caller: ROOT,
    rule: { ...summaryInput(), name: 'Always' },
  })
  await vi.waitFor(async () =>
    expect((await opened.provider.previewStateSummary({ rule })).count).toBe(2),
  )
}

const rowsOf = ({ id }: NcRule) =>
  [...(ncTable(stored, 'outbox')?.values() ?? [])].filter((row) => row['ruleId'] === id)
const stampOf = ({ id }: NcRule) => ncTable(stored, 'state-summary-stamps')?.get(id)

/** The window closes with every rule armed before it. */
async function due(rule: NcRule): Promise<void> {
  await vi.waitFor(() => expect(stampOf(rule)).toBeDefined())
  world.now = T0 + 30_000
  await vi.waitFor(() => expect(stampOf(rule)?.['lastWindowEnd']).toBe(T0))
}

/** What the log says of the summaries of this rule. */
const said = (rule: NcRule) =>
  log.entries.filter(
    ({ message, extras }) => /state summary/.test(message) && extras?.meta?.['ruleId'] === rule.id,
  )

describe('a scheduled summary and a silence, through the real centre (D1352)', () => {
  it('leaves the silenced device out and says so', async () => {
    await twoLow()
    const rule = await houseRule()
    await opened.made.createSnooze(
      { scope: 'device', deviceId: 1, durationMinutes: 300, global: true, summary: false },
      ROOT,
    )
    await due(rule)
    const row = JSON.stringify(rowsOf(rule))
    expect(row).toContain('Pier')
    expect(row).not.toContain('Buoy')
    expect(row).toContain('not listed')
  })
})

describe('a scheduled summary reads the service value when it is sent', () => {
  it('true: it is sent', async () => {
    await twoLow()
    const rule = await houseRule(SKIP)
    await due(rule)
    expect(rowsOf(rule)).toHaveLength(1)
  })

  it('false: nothing is sent, and the log says why', async () => {
    world.level = 1
    await twoLow()
    const rule = await houseRule(NOTIFY)
    await due(rule)
    expect(rowsOf(rule)).toHaveLength(0)
    expect(said(rule)).toContainEqual({
      level: 'info',
      message: 'state summary not sent — its service value does not let it',
      extras: {
        meta: expect.objectContaining({ service: 'tides', verdict: false, windowEnd: T0 }),
      },
    })
    expect(said(rule).map(({ message }) => message)).not.toContain('state summary enqueued')
  })

  it.each([
    { gate: SKIP, sent: 0, line: 'state summary not sent — its service value does not let it' },
    {
      gate: NOTIFY,
      sent: 1,
      line: 'the state summary went out with its service value not known, as the rule says',
    },
  ])('not known: the choice $gate.whenUnknown decides', async ({ gate, sent, line }) => {
    world.level = null
    await twoLow()
    const rule = await houseRule(gate)
    await due(rule)
    expect(rowsOf(rule)).toHaveLength(sent)
    expect(said(rule).find(({ message }) => message === line)?.extras?.meta).toMatchObject({
      service: 'tides',
      reason: 'expired',
    })
  })

  it('a value that turned false since the rule was saved holds it', async () => {
    await twoLow()
    const rule = await houseRule(SKIP)
    world.level = 1
    world.now = T0 - 1_000
    await opened.made.serviceValues.prime({ ownerUserId: undefined, ref: HIGH.ref })
    await due(rule)
    expect(rowsOf(rule)).toHaveLength(0)
  })
})

describe('the summary of a rule that belongs to a person', () => {
  it('is judged by what its owner reads', async () => {
    await twoLow()
    const rule = await annasRule()
    await due(rule)
    // Anna's own beach: the house is told it is not there, and this rule then stays silent.
    expect(rowsOf(rule)).toHaveLength(1)
  })

  it.each([
    3, 1,
  ])('the log says that its outcome is withheld, whatever it was (level %d)', async (level) => {
    world.level = level
    await twoLow()
    const rule = await annasRule()
    await due(rule)
    expect(said(rule)).toEqual([])
    expect(
      log.entries.filter(({ message }) => message === 'state summary of a personal rule: withheld'),
    ).toHaveLength(1)
  })
})

describe('the preview', () => {
  it('reads the value for the house, whatever owner the draft names, and once', async () => {
    await twoLow()
    const draft = summaryInput({ ...COVE, whenUnknown: 'skip' }, { ownerUserId: 'anna' })
    const before = world.reads.length
    const preview = await opened.provider.previewStateSummary({ rule: draft })
    expect(world.reads.slice(before)).toEqual([{ owner: undefined, items: ['cove'] }])
    expect(preview).toMatchObject({
      empty: true,
      count: 0,
      sections: [],
      rows: [],
      serviceValue: { verdict: null, reason: 'not-visible', passes: false },
    })
  })

  it('shows what would go out, and the reading, when the value lets it', async () => {
    await twoLow()
    const preview = await opened.provider.previewStateSummary({ rule: summaryInput(SKIP) })
    expect(preview).toMatchObject({ empty: false, count: 2, serviceValue: { verdict: true } })
  })

  it('has no reading for a rule without the condition', async () => {
    const preview = await opened.provider.previewStateSummary({ rule: summaryInput() })
    expect(preview).not.toHaveProperty('serviceValue')
  })
})

describe('sending the summary by hand', () => {
  it('false: nothing is queued, and the answer names the condition', async () => {
    world.level = 1
    await twoLow()
    const rule = await houseRule(NOTIFY)
    const before = world.reads.length
    const result = await opened.viewer['nc.testRule']({ ruleId: rule.id }, ROOT)
    expect(world.reads.length - before).toBe(1)
    expect(rowsOf(rule)).toHaveLength(0)
    expect(result.outcomes).toMatchObject([
      { matched: false, failedCondition: 'serviceValue', enqueued: 0 },
    ])
    expect(result.droppedBy).toBeUndefined()
    expect(result.stateSummary).toBeUndefined()
    expect(result.planNotes).toMatchObject([
      { conditionId: 'serviceValue', note: expect.stringContaining('It currently fails') },
    ])
  })

  it('true: it is queued, with the same note', async () => {
    await twoLow()
    const rule = await houseRule(SKIP)
    const result = await opened.viewer['nc.testRule']({ ruleId: rule.id }, ROOT)
    expect(rowsOf(rule)).toHaveLength(1)
    expect(result.planNotes).toMatchObject([
      { conditionId: 'serviceValue', note: expect.stringContaining('It currently passes') },
    ])
  })

  it('somebody else who tries the rule of a person is not told what the value says', async () => {
    world.level = 1
    await twoLow()
    const rule = await annasRule()
    const before = world.reads.length
    const result = await opened.viewer['nc.testRule']({ ruleId: rule.id }, ROOT)
    expect(world.reads).toHaveLength(before)
    expect(rowsOf(rule)).toHaveLength(1)
    expect(result.outcomes).toMatchObject([{ matched: true }])
    expect(result.planNotes).toMatchObject([
      { note: expect.stringContaining('only the owner of this rule is told') },
    ])
  })
})
