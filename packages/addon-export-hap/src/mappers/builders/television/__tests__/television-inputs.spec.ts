import { describe, expect, it } from 'vitest'
import {
  inputSourcesOf,
  MAX_TELEVISION_INPUTS,
  planInputs,
  withInputChoice,
} from '../television-inputs.js'

describe('inputSourcesOf', () => {
  it('offers every source of a player whose sources are its own', () => {
    expect(inputSourcesOf({ availableSources: ['HDMI 1', 'HDMI 2', 'HDMI 1', ''] })).toEqual([
      'HDMI 1',
      'HDMI 2',
    ])
  })

  it('offers only sequence sources of a remote: digits are channels, ir are keys', () => {
    expect(
      inputSourcesOf({
        availableSources: ['HDMI 1', 'Rai 1', 'Blue'],
        declaredSources: [
          { name: 'HDMI 1', kind: 'sequence' },
          { name: 'Rai 1', kind: 'digits' },
          { name: 'Blue', kind: 'ir' },
        ],
      }),
    ).toEqual(['HDMI 1'])
  })

  it('is bounded by what HAP allows', () => {
    const many = Array.from({ length: 120 }, (_, i) => `S${i}`)
    expect(inputSourcesOf({ availableSources: many })).toHaveLength(MAX_TELEVISION_INPUTS)
  })
})

describe('planInputs', () => {
  it('numbers new sources from 1 and reports the change', () => {
    const plan = planInputs(['A', 'B'], undefined)
    expect(plan.inputs.map((i) => [i.name, i.identifier])).toEqual([
      ['A', 1],
      ['B', 2],
    ])
    expect(plan.changed).toBe(true)
  })

  it('keeps an identifier when a source is re-ordered, removed and comes back', () => {
    const first = planInputs(['A', 'B'], undefined)
    const reordered = planInputs(['B', 'A'], first.settings)
    expect(reordered.inputs.map((i) => [i.name, i.identifier])).toEqual([
      ['B', 2],
      ['A', 1],
    ])
    expect(reordered.changed).toBe(false)
    const without = planInputs(['B'], first.settings)
    const back = planInputs(['B', 'A', 'C'], without.settings)
    expect(back.inputs.map((i) => [i.name, i.identifier])).toEqual([
      ['B', 2],
      ['A', 1],
      ['C', 3],
    ])
  })

  it('carries the operator name and visibility', () => {
    const base = planInputs(['A'], undefined).settings
    const edited = withInputChoice(withInputChoice(base, 'A', { configuredName: 'Sky' }), 'A', {
      hidden: true,
    })
    expect(planInputs(['A'], edited).inputs[0]).toEqual({
      name: 'A',
      identifier: 1,
      configuredName: 'Sky',
      hidden: true,
    })
  })
})
