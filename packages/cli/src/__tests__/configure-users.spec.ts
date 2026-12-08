import { describe, expect, it } from 'vitest'
import { readUsersSecurity } from '../mcp/configure-users.js'
import { fakeHub } from './ops-fake-hub.js'

const reads = {
  'userManagement.listUsers': [
    {
      id: 'u1',
      username: 'admin',
      isAdmin: true,
      totpEnabled: false,
      hasPassword: true,
      breakGlass: true,
      disabled: false,
      email: 'private@example.test',
    },
    {
      id: 'u2',
      username: 'anna',
      isAdmin: false,
      totpEnabled: true,
      hasPassword: true,
      breakGlass: false,
      disabled: false,
    },
  ],
  'userPasskeys.listPasskeys': (i: { userId: string }) =>
    i.userId === 'u2' ? [{ credentialId: 'cred-secret-id' }] : [],
  'userManagement.getAdminBootstrapStatus': { defaultPasswordInUse: true },
}

describe('configure_users (read-only)', () => {
  it('lists each user with role, break-glass, 2FA, passkey and password flags, and the default-password fact', async () => {
    const { ctx, calls } = fakeHub(reads)
    const out = await readUsersSecurity(ctx)
    expect(out).toMatchObject({
      adminDefaultPasswordInUse: true,
      users: [
        {
          username: 'admin',
          role: 'admin',
          breakGlass: true,
          hasTotp: false,
          hasPasskey: false,
          hasPassword: true,
        },
        { username: 'anna', role: 'user', breakGlass: false, hasTotp: true, hasPasskey: true },
      ],
    })
    // The flags survive the output scrub (a boolean under `hasPassword` is not a password), and
    // neither an email nor a credential id travels.
    const shown = JSON.stringify(out)
    expect(shown).not.toContain('private@example.test')
    expect(shown).not.toContain('cred-secret-id')
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it('says it could not read the default-password fact rather than guessing', async () => {
    const { ctx } = fakeHub({
      ...reads,
      'userManagement.getAdminBootstrapStatus': new Error('boom'),
    })
    const out = await readUsersSecurity(ctx)
    expect(out).toMatchObject({ adminDefaultPasswordInUse: null })
    expect(JSON.stringify(out)).toContain('boom')
  })

  it('is refused for a credential that is not admin-scoped', async () => {
    const { ctx, calls } = fakeHub(reads, 'protected')
    expect(JSON.stringify(await readUsersSecurity(ctx))).toContain('refused')
    expect(calls).toHaveLength(0)
  })
})
