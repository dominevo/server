/** The sentence of each state, reason and refusal of the weather, over the real English and Italian catalogues (planning#1660). */
import { describe, expect, it, vi } from 'vitest'
import en from '../../../../i18n/en.json'
import it_ from '../../../../i18n/it.json'
import {
  PLACE_REFUSAL_KEYS,
  REASON_KEYS,
  UV_KEYS,
  ageText,
  placeDetail,
  placeName,
  precipitationText,
  staleText,
  unavailableText,
  updatedText,
} from '../weather-messages.js'
import type { CalendarText } from '../use-calendar-text.js'
import { HOME, HOUR_MS } from './weather-fixtures.js'
import { ENGLISH, kit } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('@dominevo/viewer-kit', () => ({ ...kit }))

const words: Readonly<Record<string, string>> = ENGLISH
const t: CalendarText = (key, vars) => {
  const count = vars?.['count']
  const text =
    (count === undefined ? undefined : words[`${key}_${count === 1 ? 'one' : 'other'}`]) ??
    words[key]
  if (text === undefined) throw new Error(`no words for ${key}`)
  return text.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(vars?.[name]))
}
const AT = new Date(2026, 11, 14, 14, 20).getTime()

describe('the catalogues', () => {
  it('say every weather sentence in both languages', () => {
    const own = (catalogue: object): readonly string[] =>
      Object.keys(catalogue)
        .filter((key) => key.startsWith('v2.calendarApp.weather.'))
        .sort()
    expect(own(it_)).toEqual(own(en))
    for (const key of [
      ...Object.values(REASON_KEYS),
      ...Object.values(PLACE_REFUSAL_KEYS),
      ...Object.values(UV_KEYS),
    ])
      expect(own(en)).toContain(key)
  })
})

describe('what is said of a place', () => {
  it('names nothing that does not read the weather yet', () => {
    for (const catalogue of [en, it_])
      for (const key of ['places.houseAdminNote', 'remove.house', 'remove.mine'] as const)
        expect(catalogue[`v2.calendarApp.weather.${key}`]).not.toMatch(/autom|widget/i)
  })
})

describe('the age of an old forecast', () => {
  const stale = (
    ageMs: number,
    why: Parameters<typeof staleText>[0]['why'] = 'timeout',
    turnAtMs: number | null = null,
  ): string => staleText({ why, turnAtMs }, { fetchedAtMs: AT, ageMs }, 'en', t)
  it('is in minutes, hours or days, and names the reason', () => {
    expect(stale(10_000)).toMatch(/1 minute/)
    expect(stale(25 * 60_000)).toMatch(/25 minutes/)
    expect(stale(5 * HOUR_MS)).toMatch(/5 hours/)
    expect(stale(72 * HOUR_MS)).toMatch(/3 days/)
  })
  it('has a short form without the reason, for the line of the credit', () => {
    const age = (ageMs: number): string => ageText({ fetchedAtMs: AT, ageMs }, 'en', t)
    expect(age(25 * 60_000)).toMatch(/^forecast of .*2:20.*, 25 minutes ago$/)
    expect(age(HOUR_MS)).toMatch(/, 1 hour ago$/)
    expect(age(10 * HOUR_MS)).toMatch(/, 10 hours ago$/)
    expect(age(72 * HOUR_MS)).toMatch(/Dec 14, 3 days ago$/)
  })
  it('says when the turn of the place comes', () => {
    expect(stale(5 * HOUR_MS, 'turn', AT + HOUR_MS)).toMatch(/3:20|15:20/)
  })
})

describe('the other lines', () => {
  it('the next rain, or that none comes', () => {
    expect(precipitationText({ kind: 'none' }, 'en', 'Europe/Rome', t)).not.toBe('')
    for (const kind of ['rain', 'snow'] as const) {
      for (const when of ['today', 'tomorrow', 'until'] as const)
        expect(precipitationText({ kind, when, atMs: AT }, 'en', 'Europe/Rome', t)).toMatch(/\d/)
      expect(
        precipitationText({ kind, when: 'now', atMs: null }, 'en', 'Europe/Rome', t),
      ).not.toMatch(/\d|undefined/)
    }
  })
  it('an update of another day says the day', () => {
    expect(updatedText(AT, AT + HOUR_MS, 'en', t)).not.toMatch(/Dec/)
    expect(updatedText(AT, AT + 24 * HOUR_MS, 'en', t)).toMatch(/Dec/)
  })
  it('nothing to show: the reason of the hub, or that there is no forecast yet', () => {
    const base = { state: 'unavailable', reason: 'no-forecast-yet', refreshFailure: null } as const
    expect(unavailableText(base, t)).toBe(
      ENGLISH['v2.calendarApp.weather.state.unavailable.noForecast'],
    )
    expect(unavailableText({ ...base, reason: 'home-position-unread' }, t)).toBe(
      ENGLISH['v2.calendarApp.weather.state.unavailable.homeUnread'],
    )
  })
  it('a place is told apart by its region and country; the home has the word of the language', () => {
    expect(placeDetail({ region: 'North Shore', country: 'Exampleland' })).toBe(
      'North Shore, Exampleland',
    )
    expect(placeDetail({ region: null, country: 'Exampleland' })).toBe('Exampleland')
    expect(placeDetail({ region: '', country: null })).toBeUndefined()
    expect(placeName(HOME, t)).toBe('Home')
  })
})
