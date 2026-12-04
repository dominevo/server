/**
 * A stored grants row that still holds a retired item kind (the per-addon `app`
 * item of the first access model, planning#921) must neither crash a read nor
 * grant anything: the row reads as an empty grant list and the read is logged.
 */
import type { SettingsStoreClient } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { AuthManager } from '../auth-manager.js'
import { staticJwtSigningKey } from '../jwt-signing-key.js'
import { UserManager } from '../user-manager.js'

interface Row {
  readonly id: string
  readonly data: Record<string, unknown>
}

function storeOver(rows: Map<string, Row>): SettingsStoreClient {
  const client = {
    query: {
      query: async (input: { filter?: { where?: Record<string, unknown> } }) =>
        [...rows.values()].filter((r) =>
          Object.entries(input.filter?.where ?? {}).every(([k, v]) => r.data[k] === v),
        ),
    },
  }
  // Type boundary: only the read procedure the manager calls is implemented.
  return client as unknown as SettingsStoreClient
}

const STALE: Row = {
  id: 'u1',
  data: {
    id: 'u1',
    username: 'ann',
    passwordHash: 'x',
    isAdmin: false,
    allowedProviders: '*',
    allowedDevices: {},
    scopes: [
      {
        type: 'grants',
        items: [
          { kind: 'device', deviceId: 4 },
          { kind: 'app', addonId: 'media-library' },
        ],
      },
    ],
    createdAt: 1,
    updatedAt: 1,
  },
}

function manager(warn: (m: string, c?: unknown) => void): UserManager {
  const auth = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('secret'))
  return new UserManager({ getStore: () => storeOver(new Map([[STALE.id, STALE]])) }, auth, {
    warn,
  })
}

describe('a stored grants row with a retired item kind', () => {
  it('reads as an empty grant list (fail closed) and is logged, never a crash', async () => {
    const warn = vi.fn()
    const user = await manager(warn).findById('u1')
    expect(user?.scopes).toEqual([{ type: 'grants', items: [] }])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('u1')
  })

  it('does not crash listAll either', async () => {
    const warn = vi.fn()
    const all = await manager(warn).listAll()
    expect(all.map((u) => u.scopes)).toEqual([[{ type: 'grants', items: [] }]])
  })
})
