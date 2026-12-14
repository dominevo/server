import { describe, expect, it } from 'vitest'
import { conditionSupportedByRule } from '../rule-form-parsers'

describe('lockUsers / lockMethods are offered only with the lock kind (planning#1234)', () => {
  it.each(['lockUsers', 'lockMethods'])('%s', (id) => {
    expect(conditionSupportedByRule(id, { sensorKinds: ['lock'] })).toBe(true)
    expect(conditionSupportedByRule(id, { sensorKinds: ['lock', 'contact'] })).toBe(true)
    expect(conditionSupportedByRule(id, { sensorKinds: ['contact'] })).toBe(false)
    expect(conditionSupportedByRule(id, {})).toBe(false)
  })
})
