/**
 * The bottom bar's decisions (planning#1575): the section list per window and hub, the section shown when the wanted one
 * is gone, the host's Back, and the key the bar is mounted under.
 */
import { describe, expect, it } from 'vitest'
import { FIRST_SECTION, backStep, isSectionId, sectionIds, sectionsStateKey, shownSection } from '../calendar-sections.js'

describe('sectionIds', () => {
  it('a phone has four sections, in the bar order', () => {
    expect(sectionIds({ wide: false, notifyAbsent: false })).toEqual(['calendar', 'agenda', 'calendars', 'notify'])
  })
  it('a wide window has three: the calendars stay in the panel beside the grid', () => {
    expect(sectionIds({ wide: true, notifyAbsent: false })).toEqual(['calendar', 'agenda', 'notify'])
  })
  it('a hub without notification rules has no Notifications section', () => {
    expect(sectionIds({ wide: false, notifyAbsent: true })).toEqual(['calendar', 'agenda', 'calendars'])
    expect(sectionIds({ wide: true, notifyAbsent: true })).toEqual(['calendar', 'agenda'])
  })
})

describe('shownSection', () => {
  it('keeps the wanted section while it exists', () => {
    expect(shownSection('notify', sectionIds({ wide: true, notifyAbsent: false }))).toBe('notify')
  })
  it('lands on the first section when the window became wide on Calendars', () => {
    expect(shownSection('calendars', sectionIds({ wide: true, notifyAbsent: false }))).toBe(FIRST_SECTION)
  })
  it('lands on the first section when Notifications stopped existing', () => {
    expect(shownSection('notify', sectionIds({ wide: false, notifyAbsent: true }))).toBe(FIRST_SECTION)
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
  it('resumes under one key, and gives every request a key of its own', () => {
    expect(sectionsStateKey(0)).toBe('calendar')
    expect(sectionsStateKey(1)).not.toBe(sectionsStateKey(0))
    expect(sectionsStateKey(2)).not.toBe(sectionsStateKey(1))
  })
})

describe('isSectionId', () => {
  it('knows the four sections and nothing else', () => {
    expect(isSectionId('agenda')).toBe(true)
    expect(isSectionId('settings')).toBe(false)
  })
})
