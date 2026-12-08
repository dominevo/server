import type { SettingsStoreClient } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { AuthManager } from '../auth-manager.js'
import { staticJwtSigningKey } from '../jwt-signing-key.js'
import { seedLegacyAdmin } from './legacy-seeded-admin.js'
import { UserManager } from '../user-manager.js'

/**
 * The first administrator (D1141): created through `createFirstAdmin`, only while no
 * administrator exists, and atomically. A real `UserManager` (bcrypt) over one in-memory
 * users table; the store yields between steps, as a real one does, so the check-then-write
 * race a missing lock would lose is real here.
 */

interface Row {
  readonly id: string
  readonly data: Record<string, unknown>
}

function storeOver(rows: Map<string, Row>): SettingsStoreClient {
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve))
  const client = {
    query: {
      query: async (input: { filter?: { where?: Record<string, unknown> } }) => {
        await tick()
        const where = input.filter?.where
        return [...rows.values()].filter(
          (r) => where === undefined || Object.entries(where).every(([k, v]) => r.data[k] === v),
        )
      },
    },
    insert: {
      mutate: async (input: { record: Row }) => {
        await tick()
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
  // Type boundary: `SettingsStoreClient` is the generated tRPC client; the manager calls four procedures.
  return client as unknown as SettingsStoreClient
}

function freshUsers(): UserManager {
  const rows = new Map<string, Row>()
  const auth = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('secret'))
  return new UserManager({ getStore: () => storeOver(rows) }, auth)
}

describe('createFirstAdmin', () => {
  it('a fresh hub needs an admin, and nobody is seeded', async () => {
    const users = freshUsers()
    expect(await users.needsAdmin()).toBe(true)
    expect(await users.listAll()).toEqual([])
    await users.ensureAdminExists()
    expect(await users.listAll()).toEqual([])
  })

  it('creates an active break-glass admin with a password that signs in', async () => {
    const users = freshUsers()
    const outcome = await users.createFirstAdmin({ username: 'boss', password: 'a-real-password' })
    expect(outcome.kind).toBe('created')
    const boss = await users.findByUsername('boss')
    expect(boss).toMatchObject({ isAdmin: true, breakGlass: true, disabled: false })
    expect(await users.validateCredentials('boss', 'a-real-password')).not.toBeNull()
    expect(await users.needsAdmin()).toBe(false)
  })

  it('a second call is refused and creates nothing', async () => {
    const users = freshUsers()
    await users.createFirstAdmin({ username: 'boss', password: 'a-real-password' })
    const second = await users.createFirstAdmin({ username: 'intruder', password: 'another-pass' })
    expect(second).toEqual({ kind: 'refused', reason: 'admin-exists' })
    expect(await users.findByUsername('intruder')).toBeNull()
    expect((await users.listAll()).filter((u) => u.breakGlass)).toHaveLength(1)
  })

  it('concurrent calls: exactly one succeeds', async () => {
    const users = freshUsers()
    const outcomes = await Promise.all(
      ['a', 'b', 'c', 'd'].map((name) =>
        users.createFirstAdmin({ username: name, password: `password-${name}` }),
      ),
    )
    expect(outcomes.filter((o) => o.kind === 'created')).toHaveLength(1)
    expect(outcomes.filter((o) => o.kind === 'refused')).toHaveLength(3)
    expect((await users.listAll()).filter((u) => u.isAdmin)).toHaveLength(1)
  })

  it('a hub that already has an admin (the legacy seeded one) needs none and refuses', async () => {
    const users = freshUsers()
    await seedLegacyAdmin(users)
    expect(await users.needsAdmin()).toBe(false)
    const outcome = await users.createFirstAdmin({ username: 'boss', password: 'a-real-password' })
    expect(outcome).toEqual({ kind: 'refused', reason: 'admin-exists' })
  })

  it('a failed creation does not wedge the queue', async () => {
    const users = freshUsers()
    await users.create({ username: 'taken', forIdpLinking: true })
    await expect(
      users.createFirstAdmin({ username: 'taken', password: 'a-real-password' }),
    ).rejects.toThrow()
    const ok = await users.createFirstAdmin({ username: 'boss', password: 'a-real-password' })
    expect(ok.kind).toBe('created')
  })
})
