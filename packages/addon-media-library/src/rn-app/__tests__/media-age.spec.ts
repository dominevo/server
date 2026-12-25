import { describe, expect, it } from 'vitest'
import {
  agePatch,
  draftOf,
  isUnreadableLimit,
  parseAgeLimits,
  parseMyAgeLimit,
  parsePersonAge,
  type PersonAge,
} from '../media-age.js'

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
  it('nothing while nothing changed', () => {
    expect(agePatch(person(), draftOf(person()))).toBeNull()
  })

  it('only what changed', () => {
    expect(agePatch(person(), { maxAge: 16, showUnrated: false })).toEqual({ maxAge: 16 })
    expect(agePatch(person(), { maxAge: 12, showUnrated: true })).toEqual({ showUnrated: true })
    expect(agePatch(person(), { maxAge: 0, showUnrated: true })).toEqual({
      maxAge: 0,
      showUnrated: true,
    })
  })

  it('lifting the limit does not touch the switch, which is not on screen then', () => {
    expect(agePatch(person(), { maxAge: null, showUnrated: true })).toEqual({ maxAge: null })
  })

  it('an unreadable limit starts with no age chosen, and is written whole', () => {
    const damaged = person({ maxAge: null, unreadable: true, sees: null })
    expect(draftOf(damaged).maxAge).toBeUndefined()
    expect(agePatch(damaged, draftOf(damaged))).toBeNull()
    expect(agePatch(damaged, { maxAge: undefined, showUnrated: true })).toBeNull()
    expect(agePatch(damaged, { maxAge: null, showUnrated: false })).toEqual({
      maxAge: null,
      showUnrated: false,
    })
    expect(agePatch(damaged, { maxAge: 12, showUnrated: false })).toEqual({
      maxAge: 12,
      showUnrated: false,
    })
  })
})
