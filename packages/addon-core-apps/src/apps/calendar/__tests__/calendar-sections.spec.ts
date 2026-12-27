/**
 * The bottom bar's decisions (planning#1575): the section list per window and hub, the section shown when the wanted one
 * is gone, the host's Back, and the key the bar is mounted under.
 */
import { describe, expect, it } from 'vitest'
import {
  FIRST_SECTION,
  backStep,
  sectionIds,
  sectionsStateKey,
  shownSection,
} from '../calendar-sections.js'

describe('sectionIds', () => {
  it('a phone has four sections, in the bar order', () => {
    expect(sectionIds({ wide: false, notifyAbsent: false })).toEqual([
      'calendar',
      'agenda',
      'calendars',
      'notify',
    ])
  })
  it('a wide window has three: the calendars stay in the panel beside the grid', () => {
    expect(sectionIds({ wide: true, notifyAbsent: false })).toEqual([
      'calendar',
      'agenda',
      'notify',
    ])
  })
  it('a hub without notification rules has no Notifications section', () => {
    expect(sectionIds({ wide: false, notifyAbsent: true })).toEqual([
      'calendar',
      'agenda',
      'calendars',
    ])
    expect(sectionIds({ wide: true, notifyAbsent: true })).toEqual(['calendar', 'agenda'])
  })
})

describe('shownSection', () => {
  it('keeps the wanted section while it exists', () => {
    expect(shownSection('notify', sectionIds({ wide: true, notifyAbsent: false }))).toBe('notify')
  })
  it('lands on the first section when the window became wide on Calendars', () => {
    expect(shownSection('calendars', sectionIds({ wide: true, notifyAbsent: false }))).toBe(
      FIRST_SECTION,
    )
  })
  it('lands on the first section when Notifications stopped existing', () => {
    expect(shownSection('notify', sectionIds({ wide: false, notifyAbsent: true }))).toBe(
      FIRST_SECTION,
    )
  })
})

describe('backStep', () => {
  it('closes a pushed page first, whatever the section', () => {
    expect(backStep({ canPop: true, active: 'notify' })).toBe('pop')
    expect(backStep({ canPop: true, active: 'calendar' })).toBe('pop')
  })
  it('returns to the first section from any other', () => {
    expect(backStep({ canPop: false, active: 'agenda' })).toBe('first')
    expect(backStep({ canPop: false, active: 'calendars' })).toBe('first')
    expect(backStep({ canPop: false, active: 'notify' })).toBe('first')
  })
  it('leaves the app from the first section', () => {
    expect(backStep({ canPop: false, active: 'calendar' })).toBe('leave')
  })
})

describe('sectionsStateKey', () => {
  const key = (scope: string, evaluation: string, request: number): string =>
    sectionsStateKey({ scope, evaluation, request })
  it('before any request is the same at every evaluation, so the kit restores the section last chosen there', () => {
    expect(key('p1', 'e1', 0)).toBe(key('p1', 'e2', 0))
  })
  it('is another key for another hub or person, with or without a request', () => {
    expect(key('p1', 'e1', 0)).not.toBe(key('p2', 'e1', 0))
    expect(key('p1', 'e1', 3)).not.toBe(key('p2', 'e1', 3))
  })
  it('a request gets a key of its own, never one another evaluation used', () => {
    expect(key('p1', 'e1', 1)).not.toBe(key('p1', 'e1', 0))
    expect(key('p1', 'e1', 2)).not.toBe(key('p1', 'e1', 1))
    expect(key('p1', 'e1', 1)).not.toBe(key('p1', 'e2', 1))
  })
})
