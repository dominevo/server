import type { SettingsStoreClient } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { AuthManager } from '../auth-manager.js'
import { staticJwtSigningKey } from '../jwt-signing-key.js'
import { UserManager } from '../user-manager.js'

interface Row {
  readonly id: string
  readonly data: Record<string, unknown>
}

function storeOver(rows: Map<string, Row>): SettingsStoreClient {
  const matches = (row: Row, where: Record<string, unknown> | undefined): boolean =>
    where === undefined || Object.entries(where).every(([k, v]) => row.data[k] === v)
  const client = {
    query: {
      query: async (input: { filter?: { where?: Record<string, unknown> } }) =>
        [...rows.values()].filter((r) => matches(r, input.filter?.where)),
    },
    insert: {
      mutate: async (input: { record: Row }) => {
        rows.set(input.record.id, input.record)
      },
    },
    update: {
      mutate: async (input: { id: string; data: Record<string, unknown> }) => {
        rows.set(input.id, { id: input.id, data: input.data })
      },
    },
    delete: {
      mutate: async (input: { key: string }) => {
        rows.delete(input.key)
      },
    },
  }
  // Type boundary: `SettingsStoreClient` is the generated tRPC client; the
  // user manager calls only the four procedures implemented above.
  return client as unknown as SettingsStoreClient
}

function users(): UserManager {
  const rows = new Map<string, Row>()
  const auth = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('secret'))
  return new UserManager({ getStore: () => storeOver(rows) }, auth)
}

describe('profile language on the account', () => {
  it('is absent until chosen, then kept and read back', async () => {
    const mgr = users()
    const alice = await mgr.create({
      username: 'alice',
      password: 'password1',
    })
    expect((await mgr.findById(alice.id))?.language).toBeUndefined()

    await mgr.setLanguage(alice.id, 'it')
    expect((await mgr.findById(alice.id))?.language).toBe('it')
  })

  it('survives a password reset and keeps the other fields', async () => {
    const mgr = users()
    const bob = await mgr.create({
      username: 'bob',
      password: 'password1',
      isAdmin: true,
    })
    await mgr.setLanguage(bob.id, 'it')
    await mgr.resetPassword(bob.id, 'password2')
    const after = await mgr.findById(bob.id)
    expect(after?.language).toBe('it')
    expect(after?.isAdmin).toBe(true)
  })

  it('clears back to not-chosen with null', async () => {
    const mgr = users()
    const carol = await mgr.create({
      username: 'carol',
      password: 'password1',
    })
    await mgr.setLanguage(carol.id, 'it')
    await mgr.setLanguage(carol.id, null)
    expect((await mgr.findById(carol.id))?.language).toBeUndefined()
  })

  it('refuses an unknown user', async () => {
    await expect(users().setLanguage('nobody', 'en')).rejects.toThrow(/not found/i)
  })
})
