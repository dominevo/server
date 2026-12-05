/* eslint-disable @typescript-eslint/consistent-type-assertions -- the registry stub crosses a typed boundary */
import { describe, expect, it } from 'vitest'
import { liveUserCheck } from '../live-user.js'

/**
 * "Is this a user right now?" is false for a disabled one, so the OAuth consent page and the embed
 * route do not lengthen the session of a disabled account (planning#857 P3).
 * Disarm: drop the `disabled` test -> the disabled user is live.
 */
describe('liveUserCheck', () => {
  const provider = {
    listUsers: async () => [
      { id: 'on', disabled: false },
      { id: 'off', disabled: true },
    ],
  }
  const registry = { getSingleton: <T>() => provider as unknown as T }

  it('is true for an enabled user, false for a disabled, unknown or empty id', async () => {
    const live = liveUserCheck(registry)
    expect(await live('on')).toBe(true)
    expect(await live('off')).toBe(false)
    expect(await live('nobody')).toBe(false)
    expect(await live('')).toBe(false)
  })
})
