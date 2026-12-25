import { describe, expect, it } from 'vitest'
import { translatorFor } from '../i18n/index.js'
import {
  ageLabel,
  agePatch,
  draftOf,
  hiddenLine,
  isUnreadableLimit,
  limitLabel,
  parseAgeLimits,
  parseMyAgeLimit,
  parsePersonAge,
  touch,
  type PersonAge,
} from '../media-age.js'
import { activeFilters } from '../media-browse-labels.js'
import { DEFAULT_CHOICE } from '../media-browse.js'

const person = (over: Partial<PersonAge> = {}): PersonAge => ({
  userId: 'u1',
  username: 'ann',
  maxAge: 12,
  showUnrated: false,
  unreadable: false,
  sees: { movies: 4, series: 1 },
  ...over,
})

describe('what the hub answers', () => {
  it('reads the people and how many titles have no rating', () => {
    const raw = { people: [person()], unrated: { movies: 2, series: 0 } }
    expect(parseAgeLimits(raw)).toEqual(raw)
  })

  it('a row that cannot be read fails the whole answer: it is never a person without a limit', () => {
    const unrated = { movies: 0, series: 0 }
    expect(parseAgeLimits({ people: [person(), { userId: 'u2' }], unrated })).toBeNull()
    expect(parsePersonAge({ ...person(), maxAge: 13 })).toBeNull()
    expect(parsePersonAge({ ...person(), maxAge: undefined })).toBeNull()
    expect(parsePersonAge({ ...person(), unreadable: undefined })).toBeNull()
  })

  it('a count that is not known stays unknown', () => {
    expect(parsePersonAge(person({ sees: null }))?.sees).toBeNull()
  })

  it('my own limit: an age, none, or an answer that cannot be read', () => {
    expect(parseMyAgeLimit({ maxAge: 6, showUnrated: true })).toEqual({
      maxAge: 6,
      showUnrated: true,
    })
    expect(parseMyAgeLimit({ maxAge: null, showUnrated: false })?.maxAge).toBeNull()
    expect(parseMyAgeLimit({ showUnrated: false })).toBeNull()
    expect(parseMyAgeLimit({ maxAge: 7, showUnrated: false })).toBeNull()
  })

  it('knows the refusal of a stored limit that cannot be read', () => {
    expect(isUnreadableLimit(new Error('age-limit-unreadable: the age limit stored for u'))).toBe(
      true,
    )
    expect(isUnreadableLimit(new Error('timeout'))).toBe(false)
    expect(isUnreadableLimit(null)).toBe(false)
  })
})

describe('what a save sends', () => {
  it('nothing while nothing was touched', () => {
    expect(agePatch(person(), {})).toBeNull()
  })

  it('only what was touched and is another value', () => {
    expect(agePatch(person(), { maxAge: 16 })).toEqual({ maxAge: 16 })
    expect(agePatch(person(), { showUnrated: true })).toEqual({ showUnrated: true })
    expect(agePatch(person(), { maxAge: 0, showUnrated: true })).toEqual({
      maxAge: 0,
      showUnrated: true,
    })
    expect(agePatch(person({ maxAge: 16 }), { maxAge: 16 })).toBeNull()
  })

  it('a value that changed on the hub is shown, and never written back', () => {
    const touched = touch(person({ maxAge: 12 }), {}, { showUnrated: true })
    const now = person({ maxAge: 6 })
    expect(draftOf(now, touched)).toEqual({ maxAge: 6, showUnrated: true })
    expect(agePatch(now, touched)).toEqual({ showUnrated: true })
  })

  it('a field put back as it was counts as not touched', () => {
    const there = touch(person(), {}, { maxAge: 16 })
    expect(there).toEqual({ maxAge: 16 })
    const back = touch(person(), there, { maxAge: 12 })
    expect(back).toEqual({})
    expect(agePatch(person({ maxAge: 6 }), back)).toBeNull()
  })

  it('lifting the limit does not touch the switch, which is not on screen then', () => {
    expect(agePatch(person(), { maxAge: null, showUnrated: true })).toEqual({ maxAge: null })
    expect(agePatch(person({ maxAge: null }), { showUnrated: true })).toBeNull()
  })

  it('an unreadable limit starts with no age chosen, and is written whole', () => {
    const damaged = person({ maxAge: null, unreadable: true, sees: null })
    expect(draftOf(damaged, {}).maxAge).toBeUndefined()
    expect(agePatch(damaged, {})).toBeNull()
    expect(agePatch(damaged, { showUnrated: true })).toBeNull()
    expect(agePatch(damaged, { maxAge: null })).toEqual({ maxAge: null, showUnrated: false })
    expect(agePatch(damaged, { maxAge: 12 })).toEqual({ maxAge: 12, showUnrated: false })
  })
})

describe('a limit and a rating', () => {
  const words = (language: 'it' | 'en') => {
    const t = translatorFor(language)
    return {
      ratings: [ageLabel(t, 0), ageLabel(t, 12)],
      limits: [limitLabel(t, null), limitLabel(t, 0), limitLabel(t, 12)],
      own: hiddenLine(t, { kind: 'limited', maxAge: 12, showUnrated: true }),
      ownLowest: hiddenLine(t, { kind: 'limited', maxAge: 0, showUnrated: true }),
      filter: activeFilters(t, { ...DEFAULT_CHOICE, ages: [0, 12] }).map((on) => on.label),
    }
  }

  it('are never said with the same words: a limit is the highest age, a rating the lowest', () => {
    const it = words('it')
    expect(it.ratings).toEqual(['Per tutti', 'Da 12 anni'])
    expect(it.filter).toEqual(it.ratings)
    expect(it.limits).toEqual(['Nessun limite', 'Solo titoli per tutti', 'Fino a 12 anni'])
    expect(it.own).toContain('“Fino a 12 anni”')
    expect(it.ownLowest).toContain('“Solo titoli per tutti”')
    const en = words('en')
    expect(en.ratings).toEqual(['For everyone', 'From age 12'])
    expect(en.filter).toEqual(en.ratings)
    expect(en.limits).toEqual(['No limit', 'Only titles for everyone', 'Up to age 12'])
    expect(en.own).toContain('“Up to age 12”')
    expect(en.ownLowest).toContain('“Only titles for everyone”')
  })
})
