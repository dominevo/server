import { describe, expect, it } from 'vitest'
import { deriveTableModel, initialTableState } from '@dominevo/ui-library/headless'
import { NcHistoryEntrySchema } from '@dominevo/types/client'
import type { NcHistoryEntry } from '../nc-model.js'
import {
  agesOf,
  buildHistoryRows,
  buildHistoryTable,
  HISTORY_FILTER_CAMERA,
  HISTORY_FILTER_KIND,
  HISTORY_FILTER_RULE,
  HISTORY_FILTER_STATUS,
  HISTORY_FILTER_TARGET,
  HISTORY_FILTER_WHEN,
  historyAge,
  historyRowLine,
  payloadJson,
  type HistoryTableLabels,
} from '../history-table.js'

const NOW = 1_000_000_000_000
const HOUR = 3_600_000

function entry(id: string, over: Record<string, unknown> = {}): NcHistoryEntry {
  return NcHistoryEntrySchema.parse({
    id,
    ruleId: 'r1',
    ruleName: 'Front door',
    delivery: 'immediate',
    targetId: 't1',
    deviceId: 7,
    recordKind: 'object-event',
    recordId: `rec-${id}`,
    status: 'sent',
    attempts: 1,
    createdAt: NOW - 10 * 60_000,
    updatedAt: NOW - 10 * 60_000,
    subject: { className: 'person', zones: [], timestamp: NOW },
    ...over,
  })
}

const labels: HistoryTableLabels = {
  title: 'Notification',
  time: 'Sent',
  rule: 'Rule',
  status: 'Status',
  filterKind: 'Kind',
  filterRule: 'Rule',
  filterTarget: 'Device',
  filterCamera: 'Camera',
  filterStatus: 'Status',
  filterWhen: 'When',
  statusName: (s) => s,
  timeText: (at) => String(at),
}
const definition = buildHistoryTable(labels)
const idsOf = (model: { rows: readonly { id: string }[] }): string[] => model.rows.map((r) => r.id)

const entries = [
  entry('a', { createdAt: NOW - 5 * 60_000 }),
  entry('b', {
    createdAt: NOW - 3 * HOUR,
    ruleId: 'r2',
    ruleName: 'Garage',
    recordKind: 'device-event',
    status: 'dead',
    error: 'token expired',
    targetId: 't2',
    deviceId: 9,
  }),
  entry('c', { createdAt: NOW - 3 * 24 * HOUR, status: 'pending' }),
  entry('d', {
    createdAt: NOW - 30 * 24 * HOUR,
    title: 'Sent title',
    body: 'Sent body',
  }),
]
const rows = buildHistoryRows(entries, NOW)

describe('the time ranges', () => {
  it('puts a delivery in the narrowest range and every wider one', () => {
    expect(historyAge(NOW - 5 * 60_000, NOW)).toBe('hour')
    expect(historyAge(NOW - 3 * HOUR, NOW)).toBe('day')
    expect(historyAge(NOW - 3 * 24 * HOUR, NOW)).toBe('week')
    expect(historyAge(NOW - 30 * 24 * HOUR, NOW)).toBe('older')
    expect(agesOf('hour')).toEqual(['hour', 'day', 'week'])
    expect(agesOf('week')).toEqual(['week'])
    expect(agesOf('older')).toEqual(['older'])
  })

  it('the Last 24 hours chip holds the last hour too, and Older holds nothing recent', () => {
    const base = initialTableState(definition)
    const day = deriveTableModel(definition, rows, {
      ...base,
      filters: { [HISTORY_FILTER_WHEN]: ['day'] },
    })
    expect(idsOf(day).sort()).toEqual(['a', 'b'])
    const older = deriveTableModel(definition, rows, {
      ...base,
      filters: { [HISTORY_FILTER_WHEN]: ['older'] },
    })
    expect(idsOf(older)).toEqual(['d'])
  })
})

describe('the rows', () => {
  it('shows what was sent, else the rule that fired, with the failure', () => {
    expect(rows.find((r) => r.id === 'd')?.title).toBe('Sent title')
    expect(rows.find((r) => r.id === 'a')?.title).toBe('Front door')
    expect(rows.find((r) => r.id === 'b')?.error).toBe('token expired')
  })
})

describe('an external group post row', () => {
  const post = entry('bp', {
    ruleId: 'group-post',
    ruleName: 'Family',
    deviceId: 0,
    groupPost: {
      groupId: 'fam',
      groupName: 'Family',
      priority: 3,
      senderUserId: 'bob',
      members: [],
    },
  })

  it('carries the group it belongs to, a delivery to a camera does not', () => {
    const [p, d] = buildHistoryRows([post, entry('d')], NOW)
    expect(p?.groupName).toBe('Family')
    expect(d?.groupName).toBeUndefined()
  })

  it('is no camera: the camera filter offers 7 and never 0', () => {
    const all = buildHistoryRows([post, entry('d')], NOW)
    const model = deriveTableModel(definition, all, initialTableState(definition))
    expect(
      model.filters.find((f) => f.id === HISTORY_FILTER_CAMERA)?.options.map((o) => o.value),
    ).toEqual(['7'])
  })
})

describe('the History table', () => {
  it('lists the newest first', () => {
    const model = deriveTableModel(definition, rows, initialTableState(definition))
    expect(idsOf(model)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('breaks a shared millisecond by the id, as the hub does, whatever order the rows arrive in', () => {
    const same = buildHistoryRows(
      [
        entry('x1', { createdAt: NOW }),
        entry('x3', { createdAt: NOW }),
        entry('x2', { createdAt: NOW }),
      ],
      NOW,
    )
    const model = deriveTableModel(definition, same, initialTableState(definition))
    expect(idsOf(model)).toEqual(['x3', 'x2', 'x1'])
    const reversed = deriveTableModel(
      definition,
      [...same].reverse(),
      initialTableState(definition),
    )
    expect(idsOf(reversed)).toEqual(['x3', 'x2', 'x1'])
  })

  it('filters by kind, rule, device, camera and delivery status, each from the data', () => {
    const base = initialTableState(definition)
    const pick = (id: string, value: string) =>
      idsOf(
        deriveTableModel(definition, rows, {
          ...base,
          filters: { [id]: [value] },
        }),
      )
    expect(pick(HISTORY_FILTER_KIND, 'device-event')).toEqual(['b'])
    expect(pick(HISTORY_FILTER_RULE, 'r2')).toEqual(['b'])
    expect(pick(HISTORY_FILTER_TARGET, 't2')).toEqual(['b'])
    expect(pick(HISTORY_FILTER_CAMERA, '9')).toEqual(['b'])
    expect(pick(HISTORY_FILTER_STATUS, 'pending')).toEqual(['c'])
  })

  it('offers every kind and status, and the known rules, notifiers and cameras, not only the loaded rows', () => {
    const known = buildHistoryTable(labels, {
      rules: ['r1', 'r2', 'r-unseen'],
      targets: ['t1', 't-unseen'],
      cameras: ['7', '99'],
    })
    const model = deriveTableModel(known, rows, initialTableState(known))
    const offered = (id: string): readonly string[] | undefined =>
      model.filters.find((f) => f.id === id)?.options.map((o) => o.value)
    expect(offered(HISTORY_FILTER_KIND)).toEqual([
      'object-event',
      'track-end',
      'device-event',
      'package-event',
      'system-event',
    ])
    expect(offered(HISTORY_FILTER_STATUS)).toEqual(['pending', 'sent', 'dead'])
    expect(offered(HISTORY_FILTER_RULE)).toEqual(['r1', 'r2', 'r-unseen'])
    expect(offered(HISTORY_FILTER_TARGET)).toEqual(['t1', 't-unseen'])
    expect(offered(HISTORY_FILTER_CAMERA)).toEqual(['7', '99'])
  })

  it('offers the time ranges as fixed, newest first', () => {
    const model = deriveTableModel(definition, rows, initialTableState(definition))
    expect(
      model.filters.find((f) => f.id === HISTORY_FILTER_WHEN)?.options.map((o) => o.value),
    ).toEqual(['hour', 'day', 'week', 'older'])
  })

  it('searches the title, the body and the rule', () => {
    const base = initialTableState(definition)
    expect(idsOf(deriveTableModel(definition, rows, { ...base, search: 'sent body' }))).toEqual([
      'd',
    ])
    expect(idsOf(deriveTableModel(definition, rows, { ...base, search: 'garage' }))).toEqual(['b'])
  })
})

describe('historyRowLine', () => {
  const row = (body: string | undefined) => ({
    ...buildHistoryRows([entry('a', {})], NOW)[0]!,
    body,
  })
  it('shows the sent text on one line', () => {
    expect(historyRowLine(row('Person at\nthe door'), 'fold')).toBe('Person at the door')
  })
  it('falls back to the folded detail when there is no text', () => {
    expect(historyRowLine(row(undefined), 'fold')).toBe('fold')
    expect(historyRowLine(row('  \n '), 'fold')).toBe('fold')
  })
})

describe('the row picture', () => {
  it('is the first artifact the delivery carried, none without one', () => {
    const [withArt, without] = buildHistoryRows(
      [entry('a', { artifactIds: ['art-1', 'art-2'] }), entry('b')],
      NOW,
    )
    expect(withArt?.artifactId).toBe('art-1')
    expect(without?.artifactId).toBeUndefined()
  })
})

describe('a delivery whose words were withheld (planning#1600)', () => {
  it('is named by its rule and has no body, never by an empty line', () => {
    const [row] = buildHistoryRows([entry('a', { title: '', body: ' ' })], NOW)
    expect(row).toMatchObject({ title: 'Front door', body: undefined })
  })
})

describe('a replaced delivery (planning#1481)', () => {
  it('carries the name of the rule that took its place, and a sent one carries none', () => {
    const [replaced, plain] = buildHistoryRows(
      [entry('r', { replacedBy: { ruleId: 'door', ruleName: 'Doorbell' } }), entry('p')],
      NOW,
    )
    expect(replaced?.replacedByRule).toBe('Doorbell')
    expect(plain?.replacedByRule).toBeUndefined()
  })
})

describe('payloadJson', () => {
  it('is the system event data as it was sent, and nothing for a rule delivery', () => {
    expect(payloadJson(entry('p'))).toBeUndefined()
    const withEvent = entry('q', {
      subject: {
        className: 'system',
        zones: [],
        timestamp: NOW,
        systemEvent: {
          kind: 'device-offline',
          subject: 's',
          title: 't',
          body: 'b',
          data: { a: 1 },
        },
      },
    })
    expect(payloadJson(withEvent)).toBe(JSON.stringify({ a: 1 }, null, 2))
  })
})
