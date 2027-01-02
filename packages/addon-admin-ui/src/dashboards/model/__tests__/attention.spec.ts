/**
 * The tiles of what needs a hand (planning#1667): what each size shows, the counts, what was not
 * read, and who is offered "mark as replaced".
 */
import type { DeviceAttention, DeviceAttentionFamily, DeviceAttentionRow } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  type AttentionContext,
  type AttentionRead,
  type AttentionShow,
  attentionFace,
  attentionSections,
  attentionShowOf,
  batteryPercentOf,
} from '../attention'

const NOW = 1_000 * 86_400_000
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const say: AttentionContext['say'] = (key, vars) =>
  vars === undefined ? key : `${key}(${Object.values(vars).join(',')})`
const context: AttentionContext = { say, now: NOW, clock: (at) => `at${at}` }

const row = (deviceId: number, name: string, more: Partial<DeviceAttentionRow> = {}) => ({
  deviceId,
  name,
  place: null,
  item: null,
  level: null,
  word: 'low' as const,
  since: null,
  ...more,
})
const battery = (deviceId: number, percent: number): DeviceAttentionRow =>
  row(deviceId, `Battery ${deviceId}`, { level: { value: percent, unit: '%' }, place: 'Hall' })
const family = (
  rows: readonly DeviceAttentionRow[],
  more: { total?: number; unread?: number } = {},
): DeviceAttentionFamily => ({
  state: 'read',
  threshold: 20,
  total: more.total ?? rows.length,
  unread: more.unread ?? 0,
  rows: [...rows],
})
const UNREAD: DeviceAttentionFamily = { state: 'unread' }
const answer = (families: Partial<DeviceAttention['families']>): AttentionRead => ({
  status: 'ok',
  answer: {
    checkedAt: NOW,
    freshUntil: NOW + MINUTE,
    families: { batteries: null, consumables: null, offline: null, ...families },
  },
})
const SEVEN = family([4, 9, 12, 14, 17, 18, 19].map((percent, i) => battery(i + 1, percent)))
const ITEMS = family([
  row(20, 'Purifier', {
    item: { key: 'filter', name: 'Air filter', resettable: true },
    level: { value: 3, unit: '%' },
  }),
  row(21, 'Printer', {
    item: { key: 'black', name: 'Black toner', resettable: false },
    level: { value: 8, unit: '%' },
  }),
  row(22, 'Vacuum', { item: { key: 'brush', name: 'Brush' }, level: { value: 11, unit: '%' } }),
  row(22, 'Vacuum', { item: { key: 'bin', name: 'Bin', resettable: true }, word: 'full' }),
])
const GONE = family([
  row(30, 'Garden plug', { word: 'offline', since: NOW - 3 * 24 * HOUR }),
  row(31, 'Gate sensor', { word: 'offline', since: NOW - 5 * HOUR }),
  row(32, 'Stairs light', { word: 'offline', since: NOW - 20 * MINUTE }),
])
const ALL = answer({ batteries: SEVEN, consumables: ITEMS, offline: GONE })

const face = (read: AttentionRead, show: AttentionShow, w: number, h: number, ctx = context) =>
  attentionFace(attentionSections(read, show, ctx), show, { w, h }, say)
const list = (read: AttentionRead, show: AttentionShow, w: number, h: number, ctx = context) => {
  const drawn = face(read, show, w, h, ctx)
  if (drawn.form !== 'list') throw new Error(`a ${drawn.form}, not a list`)
  return drawn
}

describe('the small sizes', () => {
  it('1x1 says how many, in the words of the family', () => {
    expect(face(ALL, 'batteries', 1, 1)).toEqual({
      form: 'badge',
      icon: 'battery',
      name: 'dashboards.attention.batteriesShort',
      line: 'dashboards.attention.batteriesCount(7)',
      tone: 'warning',
    })
    expect(face(ALL, 'offline', 1, 1)).toMatchObject({ line: '3', tone: 'danger' })
    expect(face(ALL, 'all', 1, 1)).toMatchObject({ line: '14', tone: 'danger' })
  })

  it('2x1 adds the worst one: its level for a battery, its name for the others', () => {
    expect(face(ALL, 'batteries', 2, 1)).toMatchObject({
      form: 'pill',
      line: 'dashboards.attention.batteriesCount(7) · 4%',
    })
    expect(face(ALL, 'offline', 2, 1)).toMatchObject({ form: 'pill', line: 'Garden plug' })
    expect(face(ALL, 'consumables', 2, 1)).toMatchObject({ line: 'Air filter' })
  })

  it('4x1 of all of it is the three counts; of one family it stays one line', () => {
    const drawn = face(ALL, 'all', 4, 1)
    expect(drawn.form === 'counts' && drawn.counts.map(({ count, tone }) => [count, tone])).toEqual(
      [
        ['7', 'warning'],
        ['4', 'warning'],
        ['3', 'danger'],
      ],
    )
    expect(face(ALL, 'batteries', 4, 1).form).toBe('pill')
  })
})

describe('the lists', () => {
  it('2x2 keeps the five worst under the title, and the true count beside it', () => {
    const drawn = list(ALL, 'batteries', 2, 2)
    expect([drawn.columns, drawn.places, drawn.actions]).toEqual([1, false, false])
    expect(drawn.sections[0]?.count).toBe('7')
    expect(drawn.sections[0]?.rows.map(({ value }) => value)).toEqual([
      '4%',
      '9%',
      '12%',
      '14%',
      '17%',
    ])
  })

  it('4x2 is one column with the rooms while they all fit, two columns when they do not', () => {
    const five = answer({ batteries: family(SEVEN.state === 'read' ? SEVEN.rows.slice(0, 5) : []) })
    expect(list(five, 'batteries', 4, 2)).toMatchObject({ columns: 1, places: true, actions: true })
    const seven = list(ALL, 'batteries', 4, 2)
    expect([seven.columns, seven.places, seven.actions]).toEqual([2, false, false])
    expect(seven.sections[0]?.rows).toHaveLength(7)
  })

  it('4x4 of all of it shares its lines among the three, a title each', () => {
    const drawn = list(ALL, 'all', 4, 4)
    expect(drawn.columns).toBe(2)
    expect(drawn.sections.map(({ count, rows }) => [count, rows.length])).toEqual([
      ['7', 7],
      ['4', 4],
      ['3', 3],
    ])
  })

  it('shares what room there is when it is not enough, and cuts no count', () => {
    const drawn = list(ALL, 'all', 2, 2)
    // Six lines: three titles, then a line at a time.
    expect(drawn.sections.map(({ count, rows }) => [count, rows.length])).toEqual([
      ['7', 1],
      ['4', 1],
      ['3', 1],
    ])
  })

  it('says how long a device has been away, and the verdict where there is no number', () => {
    expect(list(ALL, 'offline', 2, 2).sections[0]?.rows.map(({ value }) => value)).toEqual([
      'dashboards.attention.days(3)',
      'dashboards.attention.hours(5)',
      'dashboards.attention.minutes(20)',
    ])
    expect(list(ALL, 'consumables', 2, 2).sections[0]?.rows.at(-1)?.value).toBe(
      'dashboards.attention.word.full',
    )
  })

  it('says what the hub did not send, and what told nothing, under the rows', () => {
    const cut = answer({ batteries: family([battery(1, 4)], { total: 9, unread: 2 }) })
    const [section] = list(cut, 'batteries', 4, 4).sections
    expect([section?.count, section?.note]).toEqual([
      '9',
      'dashboards.attention.more(8) · dashboards.attention.unread(2)',
    ])
  })
})

describe('what was not read is never a zero', () => {
  /** `small`: what one cell says, where that is less than the list does. */
  const blind = (read: AttentionRead, line: string, small = line) => {
    expect(face(read, 'batteries', 1, 1)).toMatchObject({ line: small, tone: 'neutral' })
    const [section] = list(read, 'batteries', 2, 2).sections
    expect([section?.count, section?.rows, section?.message?.text, section?.message?.good]).toEqual(
      ['–', [], line, false],
    )
  }

  it('a family the hub could not read', () => {
    blind(answer({ batteries: UNREAD }), 'dashboards.attention.notRead')
  })

  it('a family that was not in the answer', () => {
    blind(answer({}), 'dashboards.attention.notRead')
  })

  it('an answer that did not come: since when, where it ever came', () => {
    blind({ status: 'failed', since: null }, 'dashboards.attention.notRead')
    blind(
      { status: 'failed', since: 77 },
      'dashboards.attention.notReadSince(at77)',
      'dashboards.attention.notRead',
    )
  })

  it('an answer still on its way', () => {
    blind({ status: 'pending' }, 'dashboards.attention.reading')
  })

  it('a small tile says it was not read, without the hour it has no room for', () => {
    for (const [w, show] of [
      [1, 'batteries'],
      [2, 'batteries'],
      [1, 'all'],
    ] as const) {
      expect(face({ status: 'failed', since: 77 }, show, w, 1)).toMatchObject({
        line: 'dashboards.attention.notRead',
        tone: 'neutral',
      })
    }
  })

  it('none wrong while some told nothing is no all-clear', () => {
    blind(answer({ batteries: family([], { unread: 2 }) }), 'dashboards.attention.unread(2)')
  })

  it('all of it keeps the count it knows, marked as not all of it, beside a family that is unknown', () => {
    const read = answer({ batteries: SEVEN, consumables: UNREAD, offline: GONE })
    expect(face(read, 'all', 1, 1)).toMatchObject({ line: '10+', tone: 'danger' })
    expect(face(read, 'all', 2, 1)).toMatchObject({
      line: '10+ · dashboards.attention.notRead',
      tone: 'danger',
    })
    const drawn = face(read, 'all', 4, 1)
    expect(drawn.form === 'counts' && drawn.counts.map(({ count }) => count)).toEqual([
      '7',
      '–',
      '3',
    ])
  })

  it('none wrong in one family with some silent does not hide the rows of another', () => {
    const read = answer({
      batteries: family([], { unread: 4 }),
      consumables: family([]),
      offline: family([row(40, 'Garage')]),
    })
    expect(face(read, 'all', 1, 1)).toMatchObject({ line: '1+', tone: 'danger' })
    expect(face(read, 'all', 2, 1)).toMatchObject({
      line: '1+ · dashboards.attention.unread(4)',
      tone: 'danger',
    })
  })

  it('all of it is unknown, never fine, when what is known counts nothing and a family is unknown', () => {
    const read = answer({ batteries: family([]), consumables: UNREAD, offline: family([]) })
    expect(face(read, 'all', 1, 1)).toMatchObject({
      line: 'dashboards.attention.notRead',
      tone: 'neutral',
    })
    expect(face(read, 'all', 2, 1)).toMatchObject({
      line: 'dashboards.attention.notRead',
      tone: 'neutral',
    })
  })

  it('and nothing wrong among all that told is said, in green', () => {
    const read = answer({ batteries: family([]) })
    expect(face(read, 'batteries', 1, 1)).toMatchObject({
      line: 'dashboards.attention.fine',
      tone: 'success',
    })
    expect(list(read, 'batteries', 2, 2).sections[0]).toMatchObject({
      count: '0',
      message: { text: 'dashboards.attention.fine', good: true },
    })
  })
})

describe('mark as replaced', () => {
  const offers = (ctx = context) =>
    attentionSections(ALL, 'all', ctx).flatMap(({ rows }) =>
      rows
        .filter(({ replace }) => replace !== null)
        .map(({ key, replace, value }) => [key, replace, value]),
    )

  it('is offered for a consumable the hub called resettable, and for nothing else', () => {
    expect(offers()).toEqual([
      ['consumables:20:filter', 'offered', '3%'],
      ['consumables:22:bin', 'offered', 'dashboards.attention.word.full'],
    ])
  })

  it('a row the hub said yes for stays, as sent, until the hub stops telling of it', () => {
    const sent = new Set(['consumables:20:filter'])
    expect(offers({ ...context, sent })).toEqual([
      ['consumables:20:filter', 'sent', 'dashboards.attention.sent'],
      ['consumables:22:bin', 'offered', 'dashboards.attention.word.full'],
    ])
  })

  it('a row the device did not confirm in time is as it was, offered again, and said so under the rows', () => {
    const unconfirmed = new Set(['consumables:20:filter'])
    const [section] = attentionSections(answer({ consumables: ITEMS }), 'consumables', {
      ...context,
      unconfirmed,
    })
    expect(section?.rows[0]).toMatchObject({ value: '3%', tone: 'warning', replace: 'offered' })
    expect(section?.note).toBe('dashboards.attention.unconfirmed(Air filter,Purifier)')
  })

  it('never for a battery, whatever its row carries', () => {
    const odd = answer({
      batteries: family([
        row(1, 'Door', { item: { key: 'cell', name: 'Cell', resettable: true } }),
      ]),
    })
    expect(attentionSections(odd, 'batteries', context)[0]?.rows[0]?.replace).toBeNull()
  })

  it('has the room of a finger only in the one full-width column', () => {
    expect(list(ALL, 'consumables', 4, 2).actions).toBe(true)
    expect(list(ALL, 'consumables', 2, 2).actions).toBe(false)
    expect(list(ALL, 'all', 4, 4).actions).toBe(false)
  })
})

describe('what a tile was set to', () => {
  it('shows all of it unless told one family', () => {
    expect([
      attentionShowOf('offline'),
      attentionShowOf('nodes'),
      attentionShowOf(undefined),
    ]).toEqual(['offline', 'all', 'all'])
  })

  it('takes a whole percentage as its battery threshold, and nothing else', () => {
    expect([15, 0, 101, 12.5, '20', undefined].map(batteryPercentOf)).toEqual([
      15,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })
})
