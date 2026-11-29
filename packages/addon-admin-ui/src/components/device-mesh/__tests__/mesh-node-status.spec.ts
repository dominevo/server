import { describe, expect, it } from 'vitest'
import { availabilityOf, statusOf } from '../mesh-node-status'

describe('mesh node availability', () => {
  it('reads null as unknown, never offline', () => {
    expect(availabilityOf(null)).toBe('unknown')
    expect(statusOf(null)).toBe('unknown')
  })
  it('reads true and false as they are', () => {
    expect(statusOf(true)).toBe('online')
    expect(statusOf(false)).toBe('offline')
  })
})
