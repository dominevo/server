import { describe, expect, it } from 'vitest'
import { userManagementCapability } from '../user-management.cap.js'

const { createUser, updateUser } = userManagementCapability.methods

function messagesOf(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues.map((i) => i.message).join(' | ') ?? ''
}

describe('userManagement retired access fields', () => {
  it('createUser accepts a body without them', () => {
    expect(createUser.input.safeParse({ username: 'ann', password: 'x'.repeat(12) }).success).toBe(
      true,
    )
  })

  it.each([
    'allowedDevices',
    'allowedProviders',
  ])('createUser rejects %s and names setUserAccess', (field) => {
    const result = createUser.input.safeParse({
      username: 'ann',
      password: 'x'.repeat(12),
      [field]: '*',
    })
    expect(result.success).toBe(false)
    expect(messagesOf(result)).toContain('setUserAccess')
    expect(messagesOf(result)).toContain(field)
  })

  it.each([
    'allowedDevices',
    'allowedProviders',
  ])('updateUser rejects %s and names setUserAccess', (field) => {
    const result = updateUser.input.safeParse({ id: 'u1', [field]: {} })
    expect(result.success).toBe(false)
    expect(messagesOf(result)).toContain('setUserAccess')
  })
})
