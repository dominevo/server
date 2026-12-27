import { describe, expect, it } from 'vitest'
import { appTargetId } from '@dominevo/types'
import {
  hourChanges,
  hoursOf,
  notifyViewOf,
  openedRule,
  ownPhonesOf,
  phoneChanges,
  sharedHour,
  sharedPhones,
  switchedOn,
  type NotifyRow,
} from '../media-notify-model.js'
import { parseMyPhones, phoneGroups, phoneTargetId } from '../media-notify-phones.js'
import { clockOf, hourChoices, minuteOf, withMinute } from '../media-notify-times.js'
import {
  at,
  EVENING,
  kindOf,
  ME,
  MY_PHONES,
  readyState,
  ruleOf,
  summaryOf,
  TARGETS,
} from './media-notify-fixture.js'

const ready = kindOf('ready')
const tomorrow = summaryOf('tomorrow')
const week = summaryOf('week', [0])
const KINDS = [ready, tomorrow, week]
const MORNING = 9 * 60

function rowsOf(...args: Parameters<typeof readyState>): readonly NotifyRow[] {
  const view = notifyViewOf(readyState(...args), ME)
  if (view.status !== 'ready') throw new Error(view.status)
  return view.rows
}
const untouched = (): readonly NotifyRow[] =>
  rowsOf(
    KINDS,
    KINDS.map((kind) => ruleOf(kind)),
  )
const rowOf = (rows: readonly NotifyRow[], kindId: string): NotifyRow => {
  const row = rows.find(({ kind }) => kind.kindId === kindId)
  if (row === undefined) throw new Error(kindId)
  return row
}

describe('the rows', () => {
  it('are the declared kinds, in their order, all off before a choice', () => {
    expect(untouched().map(({ kind, status }) => [kind.kindId, status])).toEqual([
      ['ready', 'off'],
      ['tomorrow', 'off'],
      ['week', 'off'],
    ])
  })

  it('a kind offered later is one more row, whatever it is called', () => {
    const more = kindOf('never-heard-of')
    const rows = rowsOf(
      [...KINDS, more],
      [...KINDS, more].map((kind) => ruleOf(kind)),
    )
    expect(rows.at(-1)?.kind.label).toBe('Label never-heard-of')
  })

  it('leave out the rules of the house', () => {
    const house = kindOf('house', { level: 'admin', cardinality: 'many' })
    expect(rowsOf([house, ready], [ruleOf(ready)]).map(({ kind }) => kind.kindId)).toEqual([
      'ready',
    ])
  })

  it('never take the rule of another person for mine', () => {
    const theirs = ruleOf(ready, { ownerUserId: 'u2', enabled: true, rev: 3 })
    const [row] = rowsOf([ready], [theirs, ruleOf(ready)])
    expect(row?.status).toBe('off')
    expect(row?.rule?.ownerUserId).toBe(ME)
    const unknown = notifyViewOf(readyState([ready], [theirs, ruleOf(ready)]), null)
    expect(unknown.status).toBe('pending')
  })

  it('open only when there is more to set than where it is sent', () => {
    expect(untouched().map(({ opens }) => opens)).toEqual([false, true, true])
  })
})

describe('what could not be read', () => {
  it('is not off: a rule that is always there and was left out', () => {
    expect(rowsOf(KINDS, [ruleOf(ready), ruleOf(week)]).map(({ status }) => status)).toEqual([
      'off',
      'unread',
      'off',
    ])
  })

  it('is off when the person has simply not made one yet', () => {
    expect(rowsOf([kindOf('new', { canCreate: true })], [])[0]?.status).toBe('off')
  })

  it('fails the page when Media did not answer', () => {
    expect(notifyViewOf(readyState([], [], { status: 'unavailable' }), ME).status).toBe('failed')
    expect(notifyViewOf({ status: 'failed' }, ME).status).toBe('failed')
    expect(notifyViewOf(readyState([], []), ME).status).toBe('absent')
  })

  it('is told when the last read failed and the values are older', () => {
    const view = notifyViewOf(readyState([ready], [ruleOf(ready)], { refreshFailed: true }), ME)
    expect(view).toMatchObject({ status: 'ready', incomplete: true })
  })
})

describe('the shared hour', () => {
  const saved = (kind: typeof week, minute: number, days?: readonly number[]) =>
    ruleOf(kind, { rev: 1, config: { when: at(minute, days) } })

  it('is the declared one before a choice', () => {
    expect(sharedHour(untouched())).toEqual({ kind: 'same', minute: EVENING })
  })

  it('is that of the saved ones: the others have no say', () => {
    const rows = rowsOf(KINDS, [ruleOf(ready), saved(tomorrow, MORNING), ruleOf(week)])
    expect(sharedHour(rows)).toEqual({ kind: 'same', minute: MORNING })
  })

  it('is mixed when they differ, each still named', () => {
    const rows = rowsOf(KINDS, [ruleOf(ready), saved(tomorrow, MORNING), saved(week, EVENING, [0])])
    expect(sharedHour(rows)).toEqual({ kind: 'mixed' })
    expect(hoursOf(rows)).toEqual([
      { label: 'Label tomorrow', minute: MORNING },
      { label: 'Label week', minute: EVENING },
    ])
  })

  it('is none when nothing has one', () => {
    expect(sharedHour(rowsOf([ready], [ruleOf(ready)]))).toEqual({ kind: 'none' })
  })

  it('a new one changes only the hour: the days and the rest of the schedule stay', () => {
    const rows = rowsOf(KINDS, [ruleOf(ready), saved(tomorrow, MORNING), saved(week, EVENING, [0])])
    const plan = hourChanges(rows, MORNING, { kind: 'chosen', ids: [] })
    expect(plan?.changes.map(({ row, config }) => [row.kind.kindId, config])).toEqual([
      ['week', { when: at(MORNING, [0]) }],
    ])
  })

  it('leaves alone a schedule that is more than one hour, and says which', () => {
    const odd = { windows: [{ days: [1], startMinute: 60, endMinute: 300 }] }
    const rows = rowsOf(KINDS, [
      ruleOf(ready),
      ruleOf(tomorrow, { rev: 1, config: { when: odd } }),
      saved(week, EVENING, [0]),
    ])
    const plan = hourChanges(rows, MORNING, { kind: 'chosen', ids: [] })
    expect(plan?.leftOut.map(({ kind }) => kind.kindId)).toEqual(['tomorrow'])
    expect(plan?.changes.map(({ row }) => row.kind.kindId)).toEqual(['week'])
  })
})

describe('the shared phones', () => {
  const sending = (kind: typeof week, ids: readonly string[], enabled = true) =>
    ruleOf(kind, { rev: 1, enabled, config: { targetIds: ids } })

  it('are all the phones of the person before a choice, never those of others', () => {
    const own = ownPhonesOf(TARGETS, new Set(MY_PHONES))
    expect(own).toEqual(MY_PHONES)
    expect(sharedPhones(untouched(), own)).toEqual({ kind: 'default', ids: MY_PHONES })
  })

  it('leave out a phone that is switched off', () => {
    const options = TARGETS.map((target) =>
      target.id === MY_PHONES[0] ? { ...target, enabled: false } : target,
    )
    expect(ownPhonesOf(options, new Set(MY_PHONES))).toEqual([MY_PHONES[1]])
  })

  it('are not known until both reads answered', () => {
    expect(ownPhonesOf(null, new Set(MY_PHONES))).toBeNull()
    expect(ownPhonesOf(TARGETS, null)).toBeNull()
    expect(sharedPhones(untouched(), null)).toEqual({ kind: 'unread' })
  })

  it('are mixed when the saved ones differ, and one that is off without phones has no say', () => {
    const [one, two] = MY_PHONES
    const mixed = rowsOf(KINDS, [sending(ready, [one]), sending(tomorrow, [two]), ruleOf(week)])
    expect(sharedPhones(mixed, MY_PHONES)).toEqual({ kind: 'mixed' })
    const same = rowsOf(KINDS, [sending(ready, [one]), sending(tomorrow, [], false), ruleOf(week)])
    expect(sharedPhones(same, MY_PHONES)).toEqual({ kind: 'chosen', ids: [one] })
  })

  it('a new choice goes to the saved ones that differ; none is a choice too', () => {
    const [one, two] = MY_PHONES
    const rows = rowsOf(KINDS, [sending(ready, [one]), sending(tomorrow, [two]), ruleOf(week)])
    expect(phoneChanges(rows, [one]).map(({ row }) => row.kind.kindId)).toEqual(['tomorrow'])
    expect(phoneChanges(rows, []).map(({ config }) => config)).toEqual([
      { targetIds: [] },
      { targetIds: [] },
    ])
  })
})

describe('switching one on', () => {
  const HOUR = { kind: 'same', minute: MORNING } as const
  const PHONES = { kind: 'default', ids: MY_PHONES } as const

  it('one that was never saved takes the shared hour and the phones', () => {
    expect(switchedOn(rowOf(untouched(), 'week'), HOUR, PHONES)?.config).toEqual({
      targetIds: MY_PHONES,
      when: at(MORNING, [0]),
    })
  })

  it('a saved one keeps its own hour and phones', () => {
    const own = ruleOf(week, {
      rev: 2,
      config: { targetIds: [MY_PHONES[0]], when: at(EVENING, [0]) },
    })
    expect(switchedOn(rowOf(rowsOf([week], [own]), 'week'), HOUR, PHONES)?.config).toEqual({})
  })

  it('is refused while the phones are not known: it would go nowhere', () => {
    expect(switchedOn(rowOf(untouched(), 'ready'), HOUR, { kind: 'unread' })).toBeNull()
  })

  it('the sheet of one never saved opens on what it would take', () => {
    const { rule, first } = openedRule(rowOf(untouched(), 'week'), HOUR, PHONES)
    expect(first).toEqual({ targetIds: MY_PHONES, when: at(MORNING, [0]) })
    expect(rule?.targets).toEqual({ kind: 'ids', ids: MY_PHONES })
    expect(rule?.enabled).toBe(false)
  })
})

describe('the hour of a schedule', () => {
  it('midnight is a window that starts the day before', () => {
    const midnight = withMinute(at(EVENING, [0]), 0)
    expect(midnight).toMatchObject({ windows: [{ days: [6], startMinute: 1439, endMinute: 0 }] })
    expect(minuteOf(midnight)).toBe(0)
    expect(withMinute(midnight, EVENING)).toEqual(at(EVENING, [0]))
  })

  it('reads as a clock, and an hour between two choices is one of them', () => {
    expect(clockOf(EVENING)).toBe('19:00')
    expect(hourChoices(EVENING).map(clockOf).slice(0, 2)).toEqual(['06:00', '07:00'])
    expect(hourChoices(EVENING)).toHaveLength(24)
    const between = hourChoices(EVENING + 10).map(clockOf)
    expect(between.slice(13, 16)).toEqual(['19:00', '19:10', '20:00'])
  })
})

describe('the phones to pick from', () => {
  const TEXTS = { mine: 'Mine', others: 'Others', off: 'Off' }

  it('are named as the hub names them', () => {
    expect(phoneTargetId(7)).toBe(appTargetId(7))
    expect(parseMyPhones([{ deviceId: 7 }, { deviceId: 8 }])).toEqual(new Set(MY_PHONES))
    expect(parseMyPhones(null)).toBeNull()
    expect(parseMyPhones([{ deviceId: 7 }, { other: 1 }])).toBeNull()
  })

  it('do not offer the phone of somebody else, unless it is chosen already', () => {
    const offered = (chosen: readonly string[]): readonly string[] =>
      phoneGroups(TARGETS, new Set(MY_PHONES), chosen, TEXTS).flatMap(({ options }) =>
        options.map(({ value }) => value),
      )
    expect(offered([])).toEqual([...MY_PHONES, 'mail-1'])
    expect(offered(['dominevo-app-99'])).toContain('dominevo-app-99')
  })
})
