/** What a page says on top, case by case: the pieces, their order, and what is never claimed. */
import type { DeviceTile } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { alarmOff, garage } from '../../__fixtures__/controls'
import {
  lampOff,
  lampOn,
  lockLocked,
  lockUnknown,
  reading,
  text,
  tile,
} from '../../__fixtures__/tiles'
import { pageSentence, type SentenceAsk, sentenceBudget } from '../page-sentence'

const contact = (id: number, state: 'open' | 'closed' | 'unknown', name = `Window ${id}`) =>
  tile(id, { kind: 'sensor-binary', role: 'contact', state, name })
const lock = (id: number, state: string, words: string, name = 'Entrance'): DeviceTile => ({
  ...lockLocked(id, name),
  state,
  stateText: text(words),
})
const offline = (one: DeviceTile): DeviceTile => ({ ...one, state: 'offline' })
const armed = (state: string, words: string, id = 20): DeviceTile => ({
  ...alarmOff(id),
  state,
  stateText: text(words),
})

const say: SentenceAsk['say'] = (id, vars) =>
  [id, ...Object.entries(vars ?? {}).map(([key, value]) => `${key}=${String(value)}`)].join(' ')

function said(devices: readonly DeviceTile[], over: Partial<SentenceAsk> = {}): string[] {
  const ask = { devices, unread: false, readings: true, say, write: String, budget: 500, ...over }
  return pageSentence(ask).map((piece) => piece.text)
}

describe('the sentence of a page', () => {
  it.each<[string, readonly DeviceTile[], readonly string[]]>([
    ['nothing to say', [], []],
    ['lamps that are off say nothing', [lampOff(1)], []],
    ['one lamp on', [lampOn(1), lampOff(2)], ['lights count=1']],
    ['several lamps on', [lampOn(1), lampOn(2)], ['lights count=2']],
    ['every lock and contact closed', [lockLocked(1), contact(2, 'closed')], ['closed']],
    ['a silent contact: nothing of closed', [lockLocked(1), contact(2, 'unknown')], []],
    ['an offline lock: nothing of closed', [offline(lockLocked(1)), contact(2, 'closed')], []],
    ['a lock nobody knows', [lockUnknown(1)], []],
    ['a lock that is moving', [lock(1, 'moving', 'Moving')], []],
    ['a closed garage door', [garage(1)], ['closed']],
    ['shutters are not asked', [tile(1, { kind: 'cover', role: 'shutter', state: 'open' })], []],
    [
      'one contact open goes by its name',
      [contact(1, 'open', 'Kitchen')],
      ['openOne name=Kitchen'],
    ],
    ['two open are counted', [contact(1, 'open'), contact(2, 'open')], ['open count=2']],
    [
      'a garage that is partly open is open',
      [{ ...garage(1), state: 'partial' }],
      ['openOne name=Garage door'],
    ],
    [
      'one lock unlocked, in the words of the hub',
      [lock(1, 'unlocked', 'Unlocked'), contact(2, 'closed')],
      ['lockOne name=Entrance state=Unlocked'],
    ],
    [
      'two locks not locked',
      [lock(1, 'unlocked', 'Unlocked'), lock(2, 'jammed', 'Jammed')],
      ['locks count=2'],
    ],
    ['the alarm, in the words of the hub', [armed('armed_home', 'Home')], ['alarm state=Home']],
    ['an alarm nobody knows is not mentioned', [armed('unknown', '—')], []],
    [
      'alarms that disagree are not mentioned',
      [armed('armed_home', 'Home'), armed('disarmed', 'Off', 21)],
      [],
    ],
    [
      'a triggered one is said among others',
      [armed('disarmed', 'Off'), armed('triggered', 'Triggered', 21)],
      ['alarm state=Triggered'],
    ],
    [
      'temperature and humidity together',
      [reading(1, 'temperature', 'T', '21°'), reading(2, 'humidity', 'H', '48%')],
      ['readings temperature=21° humidity=48%'],
    ],
    ['temperature alone', [reading(1, 'temperature', 'T', '21°')], ['temperature value=21°']],
    ['humidity alone', [reading(2, 'humidity', 'H', '48%')], ['humidity value=48%']],
    [
      'two thermometers: neither is the page’s',
      [reading(1, 'temperature', 'In', '21°'), reading(2, 'temperature', 'Out', '8°')],
      [],
    ],
    ['an offline reading', [offline(reading(1, 'temperature', 'T', '21°'))], []],
    ['a kind it does not know', [tile(1, { kind: 'vacuum', role: 'vacuum', state: 'active' })], []],
    [
      'a contact of another role',
      [tile(1, { kind: 'sensor-binary', role: 'motion', state: 'motion' })],
      [],
    ],
  ])('%s', (_, devices, expected) => {
    expect(said(devices)).toEqual(expected)
  })

  it('claims nothing closed where a device could not be read', () => {
    expect(said([lockLocked(1)], { unread: true })).toEqual([])
  })

  it('leaves the readings to a page of one room', () => {
    expect(said([reading(1, 'temperature', 'T', '21°')], { readings: false })).toEqual([])
  })

  const house = [
    reading(1, 'temperature', 'T', '21°'),
    lockLocked(2),
    armed('armed_home', 'Home'),
    lampOn(3),
    contact(4, 'open', 'Kitchen'),
  ]

  it('is in the order of the drawing: how it is, closed, alarm, lights, what is open', () => {
    expect(said([...house.slice(0, 4)]).map((piece) => piece.split(' ')[0])).toEqual([
      'temperature',
      'closed',
      'alarm',
      'lights',
    ])
    expect(said(house).map((piece) => piece.split(' ')[0])).toEqual([
      'temperature',
      'alarm',
      'lights',
      'openOne',
    ])
  })

  it('drops the less important pieces first, and keeps what is open', () => {
    expect(said(house, { budget: 40 })).toEqual(['alarm state=Home', 'openOne name=Kitchen'])
  })

  it('counts instead of cutting a name too long to fit', () => {
    const long = 'Sliding door of the veranda towards the garden on the ground floor'
    expect(said([contact(1, 'open', long)], { budget: 60 })).toEqual(['open count=1'])
    expect(said([lock(1, 'unlocked', 'Unlocked', long)], { budget: 60 })).toEqual(['locks count=1'])
    expect(
      said([contact(1, 'open', 'Wintergartenschiebetuerkontaktsensor')], { budget: 90 }),
    ).toEqual(['open count=1'])
  })

  it('has about three lines on a narrow phone, fewer with larger type', () => {
    expect(sentenceBudget(350, 20, 1)).toBeGreaterThanOrEqual(75)
    expect(sentenceBudget(350, 20, 1)).toBeLessThanOrEqual(95)
    expect(sentenceBudget(350, 20, 2)).toBeLessThan(sentenceBudget(350, 20, 1))
  })
})
