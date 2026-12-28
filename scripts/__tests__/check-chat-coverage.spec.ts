/** The list of what the Chat covers: a capability nobody decided about, and an entry that is not true. */
import { describe, expect, it } from 'vitest'
import { type CoverageEntry, DEVICE_COVERAGE, HOME_COVERAGE } from '../lib/chat-coverage.js'
import { chatCoverageFacts } from '../lib/chat-coverage-facts.js'
import {
  type CoverageFacts,
  coverageProblems,
  renderCoverageOfChat,
} from '../lib/chat-coverage-page.js'

const FACTS: CoverageFacts = {
  deviceCaps: ['lamp', 'horn'],
  functions: new Map([
    ['home_active', 'read'],
    ['home_switch', 'propose'],
  ]),
  capsOf: new Map([
    ['home_active', ['lamp']],
    ['home_switch', ['lamp']],
  ]),
}
const LAMP: CoverageEntry = {
  area: 'lights',
  name: 'Lamps',
  reads: ['home_active'],
  proposes: ['home_switch'],
}
const HORN: CoverageEntry = {
  area: 'safety',
  name: 'Horns',
  leftOut: { what: 'Sounding', why: 'by_hand' },
}
const problems = (byCap: Readonly<Record<string, CoverageEntry>>, facts = FACTS) =>
  coverageProblems(byCap, [], facts)

describe('the list as it is', () => {
  it('decides about every capability a device can have, and says what is so', () => {
    const facts = chatCoverageFacts()
    expect(facts.deviceCaps.length).toBeGreaterThan(100)
    expect([...facts.functions.keys()]).toContain('home_camera')
    expect(coverageProblems(DEVICE_COVERAGE, HOME_COVERAGE, facts)).toEqual([])
  })

  it('what a sensor senses is read of a device, and is not among what is on', () => {
    const sensed = ['smoke', 'gas', 'flood', 'motion', 'binary']
    for (const cap of [...sensed, 'temperature-sensor', 'humidity-sensor']) {
      expect(DEVICE_COVERAGE[cap]?.reads, cap).toEqual(['home_devices'])
    }
  })
})

describe('what is refused', () => {
  it('nothing, of a whole list', () => {
    expect(problems({ lamp: LAMP, horn: HORN })).toEqual([])
  })

  it('a new capability of a device without an entry', () => {
    expect(
      problems({ lamp: LAMP, horn: HORN }, { ...FACTS, deviceCaps: ['lamp', 'horn', 'kite'] }),
    ).toEqual(['kite: a device can have it and nobody said whether the Chat covers it'])
  })

  it('an entry of a capability that is gone, and one that says nothing', () => {
    expect(problems({ lamp: LAMP, horn: HORN, kite: HORN })).toEqual([
      'kite: no device can have it',
    ])
    expect(problems({ lamp: LAMP, horn: { area: 'safety', name: 'Horns' } })).toHaveLength(1)
  })

  it('a function that does not exist, does something else, or is named nowhere', () => {
    expect(
      problems({ lamp: { ...LAMP, reads: ['home_active', 'home_gone'] }, horn: HORN }),
    ).toEqual(['lamp: "home_gone" is no function that reads'])
    expect(problems({ lamp: LAMP, horn: { ...HORN, reads: ['home_switch'] } })).toHaveLength(1)
    expect(
      problems({ lamp: { area: 'lights', name: 'Lamps', reads: ['home_active'] }, horn: HORN }),
    ).toEqual([
      'home_switch: a function of the Chat that no entry names',
      'lamp: "home_switch" uses it and the entry does not say so',
    ])
  })

  it('what a function reads or changes and the entry does not say, or says and is not so', () => {
    const but = (name: string, caps: readonly string[]): CoverageFacts => ({
      ...FACTS,
      capsOf: new Map([...FACTS.capsOf, [name, caps]]),
    })
    const whole = { lamp: LAMP, horn: HORN }
    expect(problems(whole, but('home_active', ['lamp', 'horn']))).toEqual([
      'horn: "home_active" uses it and the entry does not say so',
    ])
    expect(problems(whole, but('home_active', []))).toEqual([
      'lamp: the entry says "home_active", which does not use it',
    ])
    expect(problems(whole, but('home_switch', []))).toEqual([
      'lamp: the entry says "home_switch", which does not use it',
    ])
  })
})

describe('the page', () => {
  it('has a row for each, with the reason of what is left out', () => {
    const page = renderCoverageOfChat({ lamp: LAMP, horn: HORN }, [])
    expect(page).toContain('| Lamps | `lamp` | `home_active` | `home_switch` |  |  |')
    expect(page).toContain('| Horns | `horn` |  |  | Sounding. A mistake there can do harm')
    expect(page).toContain('2 things: 1 are read, 1 can be changed with a card')
  })
})
