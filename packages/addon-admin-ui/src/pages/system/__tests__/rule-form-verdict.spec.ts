import { describe, expect, it } from 'vitest'
import { verdictApplies } from '../rule-form-state'

describe('which triggers can ask for a verdict', () => {
  it.each(['immediate', 'track-end', 'package-event'] as const)('%s can', (delivery) => {
    expect(verdictApplies({ delivery })).toBe(true)
  })
  it('a device event cannot', () => {
    expect(verdictApplies({ delivery: 'device-event' })).toBe(false)
  })
})
