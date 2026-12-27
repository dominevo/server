/**
 * Keep in front (planning#1636), from a rule of the centre to the notification it sends: what the
 * rule says is frozen on the row, and a danger is named whatever the rule says.
 */
import {
  type InMemoryRecords,
  NcRuleInputSchema,
  NcRulePatchSchema,
  NcRuleSchema,
  type SensorEvent,
  TimelapseRuleInputSchema,
  TimelapseRulePatchSchema,
  TimelapseRuleSchema,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  NcDeviceReportRuleInputSchema,
  NcDeviceReportRuleSchema,
} from '../device-report/device-report-rule.js'
import { type NcSendInput } from '../dispatcher.js'
import { groupWindowSubject } from '../group-window-summary.js'
import { NotificationCenter } from '../index.js'
import type { NcOutboxEntry } from '../outbox.js'
import { isSafetyRow } from '../safety-notification.js'
import {
  NcSummaryRuleInputSchema,
  NcSummaryRulePatchSchema,
  NcSummaryRuleSchema,
} from '../summary/summary-rule.js'
import { NcTextCatalog } from '../text-catalog.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import {
  completeLoggerStub,
  makeNcRecords,
  ncPruneWindowsPort,
  ncTable,
} from './support/nc-test-deps.js'

const CALLER = { userId: 'admin', isAdmin: true }
const NOW = 1_786_185_854_852
const CAMERA = 101
const quiet = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

function event(kind: string, value: Record<string, unknown>): SensorEvent {
  return {
    id: `s-${kind}`,
    deviceId: CAMERA,
    sourceDeviceId: CAMERA,
    kind,
    value,
    timestamp: NOW,
  }
}
const PRESS = event('doorbell', { lastPressedAt: NOW })

interface World {
  readonly center: NotificationCenter
  readonly records: InMemoryRecords
  readonly sends: NcSendInput[]
}

let world: World
afterEach(async () => {
  await world.center.stop()
})

/** A started centre over `records`, as it is after a boot. */
async function openCentre(records: InMemoryRecords): Promise<World> {
  const sends: NcSendInput[] = []
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: records.records,
    logger: completeLoggerStub(quiet),
    pruneWindows: ncPruneWindowsPort(),
    listUsers: async () => [],
    usersWhoSeeDevice: async () => [],
    dispatcher: {
      listTargets: async () => [
        { id: 'phone', addonId: 'notifiers', name: 'Phone', kind: 'push', enabled: true },
      ],
      send: async (input) => {
        sends.push(input)
        return { success: true }
      },
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Front door',
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    now: () => NOW,
    drainIntervalMs: 5,
    ruleReloadIntervalMs: 3_600_000,
  })
  world = { center, records, sends }
  await center.start({ evaluation: true })
  return world
}

/** Sends one event through one rule and answers the notification and the stored row. */
async function sentBy(rule: Record<string, unknown>, fact: SensorEvent) {
  const { center, records, sends } = await openCentre(makeNcRecords())
  await center.buildProvider().createRule({
    rule: NcRuleInputSchema.parse({
      name: 'R',
      delivery: 'device-event',
      targets: [{ targetId: 'phone' }],
      media: {},
      ...rule,
      conditions: { devices: [CAMERA], sensorKinds: [fact.kind] },
    }),
    caller: CALLER,
  })
  center.onSensorEventPersisted(fact)
  await vi.waitFor(() => expect(sends).toHaveLength(1))
  const [row] = [...ncTable(records, 'outbox').values()]
  const { rules } = await center.buildProvider().listRules({})
  const [stored] = rules
  return { notification: sends[0]?.notification, row, stored }
}

describe('a rule of the centre', () => {
  it('a doorbell rule that says nothing keeps its press in front for 2 minutes, and stays as it was', async () => {
    const { notification, row, stored } = await sentBy({}, PRESS)
    expect(notification?.keepInFront).toEqual({ minutes: 2 })
    expect(row?.['payload']).toHaveProperty('keepInFront', { minutes: 2 })
    expect(stored).not.toHaveProperty('keepInFrontMin')
  })

  it('takes what the rule says before the default', async () => {
    const { notification } = await sentBy({ keepInFrontMin: 5 }, PRESS)
    expect(notification?.keepInFront).toEqual({ minutes: 5 })
    await world.center.stop()
    const off = await sentBy({ keepInFrontMin: 0 }, PRESS)
    expect(off.notification).not.toHaveProperty('keepInFront')
    expect(off.stored).toHaveProperty('keepInFrontMin', 0)
  })

  it('a stored value this version does not know reads as never chosen, and the rule still fires', async () => {
    const records = makeNcRecords()
    const { id, ...body } = NcRuleSchema.parse({
      ...NcRuleInputSchema.parse({
        name: 'R',
        delivery: 'device-event',
        targets: [{ targetId: 'phone' }],
        conditions: { devices: [CAMERA], sensorKinds: ['doorbell'] },
      }),
      id: 'later',
      createdBy: 'admin',
      createdAt: 1,
      updatedAt: 1,
    })
    records.seed('rules', { id, data: { ...body, keepInFrontMin: 10 } })
    const { center, sends } = await openCentre(records)
    center.onSensorEventPersisted(PRESS)
    await vi.waitFor(() => expect(sends).toHaveLength(1))
    expect(sends[0]?.notification.keepInFront).toEqual({ minutes: 2 })
  })

  it('the other stored rules read it the same way, and what is asked stays strict', () => {
    for (const { shape } of [NcRuleSchema, NcSummaryRuleSchema, TimelapseRuleSchema])
      expect(shape.keepInFrontMin.parse(10)).toBeUndefined()
    for (const { shape } of [NcRuleInputSchema, NcSummaryRuleInputSchema, TimelapseRuleInputSchema])
      expect(shape.keepInFrontMin.safeParse(10).success).toBe(false)
    for (const { shape } of [NcRulePatchSchema, NcSummaryRulePatchSchema, TimelapseRulePatchSchema])
      expect(shape.keepInFrontMin.safeParse(10).success).toBe(false)
    const delivery = { keepInFrontMin: 10 }
    expect(NcDeviceReportRuleSchema.shape.delivery.parse(delivery)).toEqual({})
    expect(NcDeviceReportRuleInputSchema.shape.delivery.safeParse(delivery).success).toBe(false)
  })

  it('a leak is a danger on any rule, and is not kept in front by itself', async () => {
    const { notification } = await sentBy({}, event('flood', { flooded: true }))
    expect(notification?.safety).toBe(true)
    expect(notification).not.toHaveProperty('keepInFront')
  })

  it('a doorbell is no danger', async () => {
    const { notification } = await sentBy({}, PRESS)
    expect(notification).not.toHaveProperty('safety')
  })
})

type Subject = NcOutboxEntry['payload']['subject']

function rowAbout(subject: Partial<Subject>): NcOutboxEntry {
  return {
    id: `row-${subject.className ?? 'x'}`,
    ruleId: 'r',
    targetId: 'phone',
    deviceId: 0,
    recordKind: 'device-event',
    recordId: 'rec',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    updatedAt: 1,
    payload: {
      ruleName: 'R',
      delivery: 'device-event',
      priority: 3,
      media: 'none',
      subject: { deviceId: 5, className: 'person', zones: [], timestamp: 1, ...subject },
    },
  }
}

const systemEvent = (kind: 'alert-critical' | 'device-online'): Subject['systemEvent'] => ({
  kind,
  subject: 's',
  title: 'T',
  body: 'B',
  data: {},
})

describe('what tells of a danger', () => {
  it('a sensor, a sound in either spelling, a critical alert', () => {
    const dangers: readonly Partial<Subject>[] = [
      { className: 'smoke' },
      { className: 'gas' },
      { className: 'carbon-monoxide' },
      { className: 'audio-siren' },
      { className: 'audio', audio: { labels: ['dog', 'glass_breaking'] } },
      { className: 'event', systemEvent: systemEvent('alert-critical') },
    ]
    for (const subject of dangers)
      expect(isSafetyRow(rowAbout(subject)), JSON.stringify(subject)).toBe(true)
    const others: readonly Partial<Subject>[] = [
      { className: 'person' },
      { className: 'audio', audio: { labels: ['dog'] } },
      { className: 'event', systemEvent: systemEvent('device-online') },
    ]
    for (const subject of others)
      expect(isSafetyRow(rowAbout(subject)), JSON.stringify(subject)).toBe(false)
  })

  it('a burst said together, when one of them is', () => {
    const rule = NcRuleSchema.parse({
      ...NcRuleInputSchema.parse({
        name: 'R',
        delivery: 'device-event',
        targets: [{ targetId: 'phone' }],
      }),
      id: 'r',
      createdBy: 'admin',
      createdAt: 1,
      updatedAt: 1,
    })
    const burst = (...entries: NcOutboxEntry[]) =>
      groupWindowSubject({
        rule,
        entries,
        texts: new NcTextCatalog({ language: 'en' }),
        nowMs: 10,
        openedAt: 1,
        targetId: 'phone',
      })?.systemEvent
    const online = rowAbout({ className: 'event', systemEvent: systemEvent('device-online') })
    const leak = { ...online, id: 'leak', payload: rowAbout({ className: 'flood' }).payload }
    expect(burst(online, leak)?.safety).toBe(true)
    expect(burst(online, { ...online, id: 'two' })).not.toHaveProperty('safety')
  })
})
