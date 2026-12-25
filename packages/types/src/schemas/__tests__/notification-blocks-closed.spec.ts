/** What a closed notification says of its blocks: a banner shows a title and about four lines. */
import { describe, expect, it } from 'vitest'
import {
  closedNotificationText,
  NOTIFICATION_CLOSED_LINE_MAX,
  type NotificationListBlock,
  type NotificationListRow,
  notificationBlocksClosed,
} from '../../index.js'

const MORE = (left: number): string => `and ${left} more`
const rows = (count: number, extra: Partial<NotificationListRow> = {}): NotificationListRow[] =>
  Array.from({ length: count }, (_, i) => ({ title: `Row ${i + 1}`, ...extra }))
const list = (...sections: NotificationListBlock['sections']): NotificationListBlock => ({
  kind: 'list',
  sections,
})
const said = (title: string | undefined, ...blocks: NotificationListBlock[]) =>
  closedNotificationText(title, notificationBlocksClosed(blocks, MORE))

describe('a closed notification that carries a list', () => {
  it.each([
    [1, 'Open doors', ['Row 1']],
    [3, 'Open doors · 3', ['Row 1', 'Row 2', 'Row 3']],
    // One row would remain: it is shown in place of "and 1 more".
    [4, 'Open doors · 4', ['Row 1', 'Row 2', 'Row 3', 'Row 4']],
    [5, 'Open doors · 5', ['Row 1', 'Row 2', 'Row 3', 'and 2 more']],
    [200, 'Open doors · 200', ['Row 1', 'Row 2', 'Row 3', 'and 197 more']],
  ])('with %i rows shows at most four lines and the true total', (count, title, lines) => {
    expect(said('Open doors', list({ rows: rows(count) }))).toEqual({
      title,
      body: lines.join('\n'),
    })
  })

  it('counts with the noun of the sender', () => {
    const agenda = { ...list({ rows: rows(5) }), noun: 'events' }
    expect(said('Agenda', agenda).title).toBe('Agenda · 5 events')
  })

  it.each([
    ['5 events upcoming', '5 events upcoming'],
    ['Offline: 5', 'Offline: 5'],
    ['Server 5.2', 'Server 5.2 · 5'],
    ['Room 15', 'Room 15 · 5'],
    ['Since 5:30', 'Since 5:30 · 5'],
  ])('a title that holds the number is left alone: %s', (given, shown) => {
    expect(said(given, list({ rows: rows(5) })).title).toBe(shown)
  })

  it('has no title when the sender gave none', () => {
    expect(said(undefined, list({ rows: rows(5) }))).not.toHaveProperty('title')
  })

  it('says a time before the title and any other value after it', () => {
    const lines = said(
      'Mixed',
      list({
        rows: [
          { title: 'Dentist', value: '09:00–10:00', detail: 'Main street 1' },
          { title: 'Call', value: '09:30 AM–10:00 AM' },
          { title: 'Calendar', value: '1.40.0 → 1.50.0' },
          { title: 'Trip', value: '–14:00' },
        ],
      }),
    ).body.split('\n')
    expect(lines).toEqual([
      '09:00 Dentist',
      '09:30 AM Call',
      'Calendar 1.40.0 → 1.50.0',
      '–14:00 Trip',
    ])
  })

  it('says a row by its closed words when the sender gave some', () => {
    const failed = { title: 'Media', value: '1.0 → 1.1', closed: 'Failed: Media' }
    expect(said('Updates', list({ rows: [failed] })).body).toBe('Failed: Media')
  })

  it('names the section of a row that is not in the first one', () => {
    const agenda = list(
      { title: 'Today — Thu 24 Dec', count: 2, rows: [{ title: 'Dentist', value: '09:00' }] },
      { title: 'Tomorrow — Fri 25 Dec', rows: [{ title: 'Car service', value: '08:15' }] },
      { rows: [{ title: 'Loose' }] },
    )
    expect(said('Agenda', agenda).body.split('\n')).toEqual([
      '09:00 Dentist',
      'Tomorrow 08:15 Car service',
      'Loose',
      'and 1 more',
    ])
  })

  it('puts danger first, then warning, and keeps the order otherwise', () => {
    const far = list({
      rows: [
        ...rows(150),
        { title: 'Low battery', tone: 'warning' },
        ...rows(40, { tone: 'success' }),
        { title: 'Water leak', tone: 'danger' },
        { title: 'Smoke', tone: 'danger' },
      ],
    })
    expect(said('Home', far).body.split('\n')).toEqual([
      'Water leak',
      'Smoke',
      'Low battery',
      'and 190 more',
    ])
  })

  it('keeps every row on one line: a line break goes, a long title is cut and its value stays', () => {
    const [first = '', second = ''] = said(
      'Long',
      list({ rows: [{ title: `${'word '.repeat(30)}`, value: '1.0 → 2.0' }, { title: 'a\nb' }] }),
    ).body.split('\n')
    expect(first.length).toBeLessThanOrEqual(NOTIFICATION_CLOSED_LINE_MAX)
    expect(first).toMatch(/… 1\.0 → 2\.0$/)
    expect(second).toBe('a b')
  })

  it('counts the rows of every block', () => {
    const text = said('Both', list({ rows: rows(2) }), list({ title: 'Other', rows: rows(4) }))
    expect(text).toEqual({ title: 'Both · 6', body: 'Row 1\nRow 2\nOther Row 1\nand 3 more' })
  })
})
