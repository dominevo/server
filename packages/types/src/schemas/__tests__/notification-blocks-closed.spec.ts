/** What a closed notification says of its blocks: a banner shows a title and about four lines. */
import { describe, expect, it } from 'vitest'
import {
  closedNotificationText,
  NOTIFICATION_CLOSED_LINE_MAX,
  NOTIFICATION_CLOSED_LINES,
  type NotificationListBlock,
  type NotificationListRow,
  notificationBlocksClosed,
  notificationTextClosed,
} from '../../index.js'

const MORE = (left: number | null): string => (left === null ? 'and more' : `and ${left} more`)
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

  it.each([
    '5 events upcoming',
    '1 addon updated',
    'Server 5.2',
    'Room \u0665',
    '(34 active, 3 skipped)',
  ])('a title that holds a number gets no second one: %s', (title) => {
    expect(said(title, list({ rows: rows(5) })).title).toBe(title)
  })

  it('claims no total when its sender only knows "at least"', () => {
    const many = list({ title: 'Active', count: '15+', rows: rows(5) })
    expect(said('Sensors', many)).toEqual({
      title: 'Sensors',
      body: 'Row 1\nRow 2\nRow 3\nand more',
    })
    // One section that is not known makes the whole message not known.
    expect(said('Sensors', list({ rows: rows(2) }), many).title).toBe('Sensors')
  })

  it('counts no remark, and says it last when there is room', () => {
    const remark: NotificationListRow = { title: 'Could not be read', remark: true }
    const home = (count: number) =>
      said(
        'Home',
        list({ title: 'Doors', rows: [remark] }, { title: 'Windows', rows: rows(count) }),
      )
    expect(home(2)).toEqual({
      title: 'Home \u00B7 2',
      body: 'Windows Row 1\nWindows Row 2\nCould not be read',
    })
    expect(home(5)).toEqual({
      title: 'Home \u00B7 5',
      body: 'Windows Row 1\nWindows Row 2\nWindows Row 3\nand 2 more',
    })
    expect(said('Home', list({ rows: [remark] }))).toEqual({
      title: 'Home',
      body: 'Could not be read',
    })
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

  it('says a row by its brief when the sender gave one', () => {
    const failed = { title: 'Media', value: '1.0 → 1.1', brief: 'Failed: Media' }
    expect(said('Updates', list({ rows: [failed] })).body).toBe('Failed: Media')
    // It stands alone, in a later section too.
    const later = list({ title: 'Barn', rows: rows(1) }, { title: 'House', rows: [failed] })
    expect(said('Updates', later).body).toBe('Row 1\nFailed: Media')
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

  it('says a day in words without its date in brackets where both have no room', () => {
    const second = (title: string): string | undefined =>
      said(
        'Agenda',
        list({ rows: [{ title: 'Dentist' }] }, { title, rows: [{ title: 'Bins' }] }),
      ).body.split('\n')[1]
    expect(second('Domani (mer 30 dic)')).toBe('Domani Bins')
    expect(second('Tra 2 giorni (gio 31 dic)')).toBe('Tra 2 giorni Bins')
    expect(second('In 2 days (Thu, Dec 31)')).toBe('In 2 days Bins')
    // One that fits is said whole.
    expect(second('Barn (north)')).toBe('Barn (north) Bins')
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
      list({
        rows: [
          { title: `${'word '.repeat(30)}`, value: '1.0 → 2.0' },
          { title: 'a\nb' },
          ...rows(2),
        ],
      }),
    ).body.split('\n')
    expect(first.length).toBeLessThanOrEqual(NOTIFICATION_CLOSED_LINE_MAX)
    expect(first).toMatch(/… 1\.0 → 2\.0$/)
    expect(second).toBe('a b')
  })

  it('lets few rows run on into the lines they leave free', () => {
    const brief = `Media could not be updated: ${'the disk is full '.repeat(20)}`
    const alone = said('Update failed', list({ rows: [{ title: 'Media', brief }] })).body
    expect(alone.length).toBeGreaterThan(3 * NOTIFICATION_CLOSED_LINE_MAX)
    expect(alone.length).toBeLessThanOrEqual(
      NOTIFICATION_CLOSED_LINES * NOTIFICATION_CLOSED_LINE_MAX,
    )
    const four = said('Updates', list({ rows: [{ title: 'Media', brief }, ...rows(3)] })).body
    expect(four.split('\n')[0]?.length).toBeLessThanOrEqual(2 * NOTIFICATION_CLOSED_LINE_MAX)
  })

  it('counts the rows of every block', () => {
    const text = said('Both', list({ rows: rows(2) }), list({ title: 'Other', rows: rows(4) }))
    expect(text).toEqual({ title: 'Both · 6', body: 'Row 1\nRow 2\nOther Row 1\nand 3 more' })
  })
})

describe('a closed notification whose drawing has no blocks', () => {
  const closed = (text: string) => notificationTextClosed(text, MORE)

  it('says a text of four lines whole, and of a longer one the first three', () => {
    expect(closed('a\n\nb\nc\nd')).toEqual({ total: null, body: 'a\nb\nc\nd' })
    expect(closed('a\nb\nc\nd\ne')).toEqual({ total: null, body: 'a\nb\nc\nand more' })
  })

  it('never ends in the middle of a word', () => {
    const plot = 'The keeper comes home and nobody waits '.repeat(20).trim()
    const [first, second = ''] = closed(`Ready to watch\n${plot}`).body.split('\n')
    expect(first).toBe('Ready to watch')
    expect(second.length).toBeLessThanOrEqual(2 * NOTIFICATION_CLOSED_LINE_MAX)
    expect(second).toMatch(/\u2026$/)
    expect(`${plot} `).toContain(`${second.slice(0, -1).trim()} `)
  })

  it('gives a line its sender wrote the room of the row after it, and still says what is left', () => {
    const brief = 'Media (Barn) not updated: the disk is full'
    const sent = [
      { title: 'Media', brief, tone: 'danger' as const },
      ...['Calendar', 'Lights', 'Doorbell', 'Alarm'].map((title) => ({ title })),
    ]
    const { body } = notificationBlocksClosed([{ kind: 'list', sections: [{ rows: sent }] }])
    const lines = body.split('\n')
    expect(lines.slice(0, 2)).toEqual([brief, 'Calendar'])
    expect(lines).toHaveLength(3)
    expect(lines[2]).toContain('3')
    const tall = lines.map((line) => Math.ceil(line.length / NOTIFICATION_CLOSED_LINE_MAX))
    expect(tall.reduce((sum, line) => sum + line, 0)).toBe(NOTIFICATION_CLOSED_LINES)
  })
})
