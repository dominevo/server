import {
  NC_CONDITION_CATALOG,
  type NcConditionDescriptor,
  type NcConditions,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { conditionSupportedByRule } from '../rule-form-parsers'
import { buildConditions, withLocalConditionDescriptors } from '../rule-form-save'

describe('lockUsers / lockMethods are offered only with the lock kind (planning#1234)', () => {
  it.each(['lockUsers', 'lockMethods'])('%s', (id) => {
    expect(conditionSupportedByRule(id, { sensorKinds: ['lock'] })).toBe(true)
    expect(conditionSupportedByRule(id, { sensorKinds: ['lock', 'contact'] })).toBe(true)
    expect(conditionSupportedByRule(id, { sensorKinds: ['contact'] })).toBe(false)
    expect(conditionSupportedByRule(id, {})).toBe(false)
  })
})

describe('a save keeps the lock conditions even when the served catalog predates them', () => {
  const served: NcConditionDescriptor[] = NC_CONDITION_CATALOG.filter((d) => d.id === 'sensorKinds')
  const conditions: NcConditions = {
    sensorKinds: ['lock'],
    lockUsers: [{ name: 'Alice' }],
    lockMethods: ['pin'],
  }

  it('buildConditions over the served catalog plus the local descriptors', () => {
    const out = buildConditions(conditions, 'device-event', withLocalConditionDescriptors(served))
    expect(out.lockUsers).toEqual([{ name: 'Alice' }])
    expect(out.lockMethods).toEqual(['pin'])
  })

  it('an emptied selection is omitted, never saved as an empty array', () => {
    const out = buildConditions(
      { sensorKinds: ['lock'], lockUsers: [], lockMethods: [] },
      'device-event',
      withLocalConditionDescriptors(served),
    )
    expect(out).not.toHaveProperty('lockUsers')
    expect(out).not.toHaveProperty('lockMethods')
  })
})
