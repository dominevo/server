import { describe, expect, it } from 'vitest'
import { isEnabledAdmin } from '../admin-users.js'

/**
 * A disabled administrator derives no authority (planning#857 P3).
 * Disarm: drop the `disabled` test -> the disabled admin is still an admin.
 */
describe('isEnabledAdmin', () => {
  const users = [
    { id: 'a', isAdmin: true },
    { id: 'b', isAdmin: true, disabled: true },
    { id: 'c', isAdmin: false },
  ]

  it('is true for an enabled admin only', () => {
    expect(isEnabledAdmin(users, 'a')).toBe(true)
    expect(isEnabledAdmin(users, 'b')).toBe(false)
    expect(isEnabledAdmin(users, 'c')).toBe(false)
    expect(isEnabledAdmin(users, 'nobody')).toBe(false)
  })
})
