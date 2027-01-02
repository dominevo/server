/** A state summary and a grouped burst DRAWN (planning#1607): the rows of one list. */
import {
  DeviceType,
  judgeNotificationBlocks,
  type NcRule,
  NcRuleInputSchema,
  NcRuleSchema,
  notificationBlocksClosed,
  type NcSystemEventKind,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordingLogger } from '../../__tests__/device-prune-harness.js'
import { makeNcRecords } from '../../__tests__/support/nc-test-deps.js'
import type { NcRuleSubject } from '../../rule-engine.js'
import { NcTextCatalog } from '../../text-catalog.js'
import EN from '../../texts/en.json' with { type: 'json' }
import type { NcStateItem, NcStateSectionId } from '../state-model.js'
import type { NcStateSectionResult } from '../state-summary.js'
import { stateSummaryBlocks } from '../state-summary-blocks.js'
import { NcStateSummaryService } from '../state-summary-service.js'

const NOW = Date.UTC(2026, 8, 26, 8, 0)
const SINCE = NOW - 3_600_000

interface ItemInput {
  readonly kind: NcSystemEventKind
  readonly lineKey?: string
  readonly params?: Readonly<Record<string, string>>
  readonly device?: { readonly id: number; readonly name: string; readonly type?: string }
  readonly update?: NcStateItem['update']
}

function item(section: NcStateSectionId, input: ItemInput): NcStateItem {
  const { kind, lineKey, params = {}, device, update } = input
  return {
    section,
    ...(lineKey === undefined ? {} : { lineKey }),
    params: { ...params, ...(device === undefined ? {} : { deviceName: device.name }) },
    since: SINCE,
    subject: {
      kind,
      subject: `${kind}:${device?.id ?? ''}`,
      data: {},
      ...(device === undefined ? {} : { deviceId: device.id }),
      ...(device?.type === undefined ? {} : { deviceType: device.type }),
    },
    ...(update === undefined ? {} : { update }),
  }
}

const read = (id: NcStateSectionId, items: readonly NcStateItem[]): NcStateSectionResult => ({
  id,
  status: 'read',
  items,
})

function draw(sections: readonly NcStateSectionResult[], language: 'en' | 'it' = 'en') {
  const texts = new NcTextCatalog({ language })
  const blocks = stateSummaryBlocks({ texts, nowMs: NOW, timeZone: 'UTC', sections })
  if (blocks !== undefined) expect(judgeNotificationBlocks(blocks).ok).toBe(true)
  return blocks?.[0]?.sections
}

const FRONT = { id: 1, name: 'Front', type: DeviceType.Camera }
const LAMP = { id: 2, name: 'Lamp' }

describe('the state sections as rows', () => {
  it('a state is a section: the name, its type under it and since when, with its own mark', () => {
    const sections = draw([
      read('device-state', [
        item('device-state', {
          kind: 'device-offline',
          lineKey: 'summary.line.device-offline',
          device: FRONT,
        }),
        item('device-state', {
          kind: 'device-disabled',
          lineKey: 'summary.line.device-disabled',
          device: LAMP,
        }),
      ]),
    ])
    expect(sections).toEqual([
      {
        title: 'Offline',
        count: 1,
        rows: [
          {
            title: 'Front',
            detail: 'Camera',
            value: 'since 07:00 AM',
            // A name and a time alone would not say what happened while the message is closed.
            brief: expect.stringMatching(/^Front.*offline/),
            tone: 'danger',
            deviceId: FRONT.id,
          },
        ],
      },
      {
        title: 'Switched off',
        count: 1,
        rows: [
          {
            title: 'Lamp',
            value: 'since 07:00 AM',
            brief: expect.stringMatching(/^Lamp.*(disabled|off)/),
            tone: 'muted',
            deviceId: LAMP.id,
          },
        ],
      },
    ])
  })

  it('batteries with a level stand apart from the ones that only report, a critical one in red', () => {
    const low = (id: number, percentage: string) =>
      item('battery', {
        kind: 'device-battery-low',
        lineKey: 'system.device-battery-low.body',
        params: { percentage },
        device: { id, name: `Sensor ${id}` },
      })
    const sections = draw([
      read('battery', [
        low(1, '14'),
        item('battery', {
          kind: 'device-battery-low',
          lineKey: 'system.device-battery-low.body.binary',
          device: LAMP,
        }),
        low(3, '4'),
      ]),
    ])
    expect(sections).toMatchObject([
      {
        title: 'Running low',
        count: 2,
        rows: [
          { title: 'Sensor 1', value: '14%', tone: 'warning', valueTone: 'warning' },
          { title: 'Sensor 3', value: '4%', tone: 'danger', valueTone: 'danger' },
        ],
      },
      { title: 'Reporting a low battery', count: 1, rows: [{ title: 'Lamp', tone: 'warning' }] },
    ])
  })

  it('consumables stand under their device, in the language of the hub', () => {
    const part = (lineKey: string, itemKey: string, percentage?: string) => ({
      ...item('consumables', {
        kind: 'device-consumable-low' as const,
        lineKey,
        params: { item: itemKey, itemKey, ...(percentage === undefined ? {} : { percentage }) },
        device: { id: 9, name: 'Robot' },
      }),
      device: { id: 9, name: 'Robot' },
    })
    const sections = draw(
      [
        read('consumables', [
          part('summary.line.consumable.part', 'filter', '0'),
          part('summary.line.consumable.product', 'rinse'),
        ]),
      ],
      'it',
    )
    expect(sections).toMatchObject([
      {
        title: 'Robot',
        count: 2,
        rows: [
          { title: 'Filtro', value: '0%', brief: 'Robot: Filtro 0%', tone: 'danger' },
          { value: 'in esaurimento', brief: expect.stringMatching(/^Robot: /), tone: 'warning' },
        ],
      },
    ])
  })

  it('updates of every section stand once under their node, a failure with since when', () => {
    const update = (part: 'server' | 'addon', nodeId: string, failed = false) =>
      item(part === 'addon' ? 'addon-updates' : 'updates', {
        kind: 'addon-update-available',
        update: {
          nodeId,
          nodeName: nodeId === 'hub' ? 'Main' : 'Attic',
          part,
          packageName: 'pkg',
          fromVersion: '1.0.0',
          toVersion: '1.1.0',
          outcome: failed ? 'failed' : 'available',
        },
      })
    const versions = '1.0.0 → 1.1.0'
    const sections = draw([
      read('addon-updates', [update('addon', 'attic'), update('addon', 'hub')]),
      read('updates', [update('server', 'hub'), update('server', 'attic', true)]),
    ])
    expect(sections).toEqual([
      {
        title: 'Main',
        count: 2,
        rows: [
          { title: 'Server', value: versions, detail: 'available', tone: 'info' },
          { title: 'pkg', value: versions, detail: 'available', tone: 'info' },
        ],
      },
      {
        title: 'Attic',
        count: 2,
        rows: [
          {
            title: 'Server',
            detail: expect.stringMatching(/^failed since \d/),
            value: versions,
            brief: 'Server (Attic) not updated',
            tone: 'danger',
          },
          { title: 'pkg', value: versions, detail: 'available', tone: 'info' },
        ],
      },
    ])
  })

  it('a section that could not be read says so, and never counts zero', () => {
    expect(draw([{ id: 'battery', status: 'unavailable', items: [], reason: 'x' }])).toEqual([
      {
        title: 'Low batteries',
        rows: [{ title: 'The state could not be read', tone: 'muted', remark: true }],
      },
    ])
    const unread: NcStateSectionResult = { id: 'battery', status: 'unavailable', items: [] }
    const offline = item('device-state', {
      kind: 'device-offline',
      lineKey: 'summary.line.device-offline',
      device: FRONT,
    })
    const blocks = stateSummaryBlocks({
      texts: new NcTextCatalog({ language: 'en' }),
      nowMs: NOW,
      timeZone: 'UTC',
      sections: [read('device-state', [offline]), unread],
    })
    expect(notificationBlocksClosed(blocks ?? []).total).toBe(1)
  })

  it('every line a summary or a burst can say has a row of its own, not its sentence', () => {
    const lines = Object.keys(EN).filter((key) =>
      /^(summary\.line\.|system\.device-(battery|consumable)-(low|normal)\.body)/.test(key),
    )
    expect(lines.length).toBeGreaterThan(30)
    const texts = new NcTextCatalog({ language: 'en' })
    const params = { item: 'filter', percentage: '20', nodeId: 'n1', addons: 'a', message: 'm' }
    const versions = { packageName: 'p', currentVersion: '1', latestVersion: '2', toVersion: '3' }
    for (const lineKey of lines) {
      const vars = { ...params, ...versions, profile: 'main' }
      const one = item('nodes', { kind: 'node-offline', lineKey, params: vars, device: FRONT })
      const row = draw([read('nodes', [one])])?.[0]?.rows[0]
      const since = '07:00 AM'
      const sentence = texts.text({
        key: lineKey,
        vars: { ...vars, deviceLabel: 'Front (Camera)', since },
      })
      expect([row?.title, row?.detail], lineKey).not.toContain(sentence)
      expect(JSON.stringify(row), lineKey).not.toMatch(/\{\{|""/)
    }
  })

  it('a line nobody gave a shape is the device over its own words', () => {
    const sections = draw([
      read('nodes', [
        item('nodes', {
          kind: 'node-offline',
          lineKey: 'summary.line.device-back',
          device: FRONT,
        }),
        item('nodes', { kind: 'node-offline', lineKey: 'summary.line.node-offline' }),
      ]),
    ])
    // Neither the unknown key nor the missing node id leaves an empty title.
    expect(sections?.[0]?.rows.every((row) => row.title.trim() !== '')).toBe(true)
    expect(draw([read('nodes', [])])).toBeUndefined()
  })
})

describe('a summary sent with its drawing', () => {
  const ruleWith = (onSchedule: Record<string, unknown>): NcRule =>
    NcRuleSchema.parse({
      ...NcRuleInputSchema.parse({
        name: 'State',
        delivery: 'system-event',
        conditions: {
          systemEvent: { kinds: ['device-offline', 'device-battery-low'] },
        },
        targets: [{ targetId: 't' }],
        systemEventDelivery: {
          mode: 'modes',
          onActivation: true,
          onDeactivation: false,
          onSchedule: {
            schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] },
            grouping: 'rule',
            ...onSchedule,
          },
        },
      }),
      id: 'r1',
      createdBy: 'admin',
      createdAt: 0,
      updatedAt: 0,
    })

  /** What a test of the rule enqueues, with that many devices offline and the batteries unread. */
  async function testOf(rule: NcRule, offline: number, nameLength = 8) {
    const sent: NcRuleSubject[] = []
    const log = makeRecordingLogger()
    const name = (id: number): string => `${id} `.padEnd(nameLength, 'x')
    const service = new NcStateSummaryService({
      records: makeNcRecords().records,
      logger: log.logger,
      now: () => NOW,
      scheduleSite: () => ({ lat: 0, lon: 0, timeZone: 'UTC' }),
      rules: () => [rule],
      alerts: () => null,
      liveness: () =>
        Array.from({ length: offline }, (_, at) => ({
          subject: `device:${at + 1}`,
          state: 'offline' as const,
          kind: 'device-offline' as const,
          deviceId: at + 1,
          updatedAt: SINCE,
        })),
      lookup: (id) => ({ deviceId: id, name: name(id), type: DeviceType.Camera, isCamera: true }),
      devicesAnswered: () => true,
      livenessHoldoffMs: 0,
      isMuted: () => false,
      texts: () => new NcTextCatalog({ language: 'en' }),
      enqueue: async (_rule, subject) => {
        sent.push(subject)
        return { inserted: 1, rows: [], targetIds: ['t'] }
      },
    })
    await service.load()
    await service.test(rule)
    return { sent, log }
  }
  const itemsOf = (subject: NcRuleSubject | undefined) =>
    subject?.content?.data.collections?.['b0.items'] ?? []

  it('carries the items its words list, whatever their number, and keeps its words', async () => {
    const { sent } = await testOf(ruleWith({}), 300)
    const items = itemsOf(sent[0])
    expect(items.length).toBeGreaterThan(50)
    expect(items.at(-1)?.['rest']).toEqual({ t: 'text', v: `\u2026and ${301 - items.length} more` })
    expect(items[0]?.['count']).toEqual({ t: 'text', v: '300' })
    // Not every item travels, so the words stay: closed, and over the drawing.
    expect(sent[0]).not.toHaveProperty('closed')
    expect(sent[0]?.besideBody).toBe(true)
    expect(sent[0]?.systemEvent?.textParams?.['summaryText']).toContain(
      'Offline or off:\n\u2022 1 ',
    )
  })

  it('closes in four lines with the true total when every item is drawn', async () => {
    const { sent } = await testOf(ruleWith({}), 150)
    // The batteries that could not be read are no 151st item.
    expect(sent[0]?.closed?.total).toBe(150)
    expect(sent[0]?.closed?.body.split('\n')).toHaveLength(4)
    expect(sent[0]?.closed?.body).toMatch(/\nand 147 more$/)
  })

  it('a row per section draws only its own section', async () => {
    const { sent } = await testOf(ruleWith({ grouping: 'section' }), 2)
    expect(sent.map((subject) => itemsOf(subject).length)).toEqual([2, 1])
  })
  it('a verbatim send is the words of the operator, with nothing beside them', async () => {
    const { sent } = await testOf(ruleWith({ verbatim: true }), 2)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.content).toBeUndefined()
  })
})

describe('a row names its device (D1352)', () => {
  it('carries the id of the device it is about; a line about no device carries none', () => {
    const sections = draw([
      read('device-state', [
        item('device-state', {
          kind: 'device-offline',
          lineKey: 'summary.line.device-offline',
          device: FRONT,
        }),
        item('device-state', {
          kind: 'device-offline',
          lineKey: 'summary.line.device-offline',
          device: LAMP,
        }),
        item('device-state', { kind: 'device-offline', lineKey: 'summary.line.device-offline' }),
      ]),
    ])
    const rows = sections?.flatMap((section) => section.rows) ?? []
    expect(rows.map((row) => row.deviceId)).toEqual([FRONT.id, LAMP.id, undefined])
  })
})
