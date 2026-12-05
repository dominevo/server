import { describe, expect, it } from 'vitest'
import { userGrantsOf } from '../user-grants.js'

/**
 * A disabled user is left out of the rule fan-out (planning#857 P3).
 * Disarm: drop the `disabled` filter -> the disabled user is still notified.
 */
describe('userGrantsOf', () => {
  it('keeps enabled users with their grants and drops a disabled one', () => {
    const grants = userGrantsOf([
      { id: 'a', isAdmin: false, allowedDevices: { cam: ['1'] } },
      { id: 'b', isAdmin: true, allowedDevices: {}, disabled: true },
      { id: 'c', isAdmin: true, allowedDevices: {}, disabled: false },
    ])
    expect(grants).toEqual([
      { id: 'a', isAdmin: false, allowedDevices: { cam: ['1'] } },
      { id: 'c', isAdmin: true, allowedDevices: {} },
    ])
  })
})
