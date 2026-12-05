/* eslint-disable @typescript-eslint/consistent-type-assertions -- the AddonContext stub crosses a typed boundary */
import type { AddonContext } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createHubAccessGate } from './hub-access-source.js'

/**
 * The production wiring reads `userManagement.listUsers`; a disabled user derives NO access, so the
 * gate answers "unknown-user" for it (planning#857 P3).
 * Disarm: drop the `disabled` filter in `listUserGrants` -> the disabled user resolves as found.
 */
function gateFor(users: readonly Record<string, unknown>[]) {
  const ctx = {
    logger: {
      info() {},
      warn() {},
      error() {},
      debug() {},
      child() {
        return this
      },
      withTags() {
        return this
      },
    },
    api: {
      userManagement: { listUsers: { query: async () => users } },
      deviceManager: { getDevice: { query: async () => null } },
    },
  } as unknown as AddonContext
  return createHubAccessGate(ctx)
}

describe('createHubAccessGate', () => {
  const users = [
    { id: 'on', isAdmin: true, scopes: [], disabled: false },
    { id: 'off', isAdmin: true, scopes: [], disabled: true },
  ]

  it('resolves an enabled user and treats a disabled one as nobody', async () => {
    const gate = gateFor(users)
    expect((await gate.principal('on')).kind).toBe('found')
    expect((await gate.principal('off')).kind).toBe('unknown-user')
  })
})
