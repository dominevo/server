import { describe, expect, it } from 'vitest'
import {
  inputSourcesOf,
  inputTypeOf,
  MAX_TELEVISION_INPUTS,
  planInputs,
  withInputChoice,
} from '../television-inputs.js'

const input = (name: string): { name: string; kind: 'input' } => ({ name, kind: 'input' })

describe('inputSourcesOf', () => {
  it('offers every source once, in declared order, whatever its kind', () => {
    expect(
      inputSourcesOf({
        sources: [
          input('HDMI 1'),
          { name: 'Rai 1', kind: 'channel' },
          { name: 'Netflix', kind: 'app' },
          input('HDMI 1'),
          input(''),
        ],
      }),
    ).toEqual(['HDMI 1', 'Rai 1', 'Netflix'])
  })

  it('is bounded by what HAP allows', () => {
    const many = Array.from({ length: 120 }, (_, i) => input(`S${i}`))
    expect(inputSourcesOf({ sources: many })).toHaveLength(MAX_TELEVISION_INPUTS)
  })
})

describe('inputTypeOf', () => {
  it('draws a channel as a tuner, an app as an application and an input as HDMI', () => {
    expect([inputTypeOf('channel'), inputTypeOf('app'), inputTypeOf('input')]).toEqual([
      'TUNER',
      'APPLICATION',
      'HDMI',
    ])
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
