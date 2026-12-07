/**
 * A stored grants row that still holds a retired item kind (the per-addon `app`
 * item of the first access model, planning#921) must neither crash a read nor
 * grant anything. Only the retired item is dropped: the valid items (the device
 * grants) are kept, so a re-save of the user cannot wipe them, and the read is
 * logged with the user id.
 *
 * Driven through the production path: a `usersKind` record handle, the same
 * `rowToUser` read the hub runs.
 *
 * Disarm (run): make `failClosedStaleGrants` return `items: []` whole, or skip
 * it → the "keeps the device grant" and "re-save" cases fail.
 */
import type { RecordKindHandle, RecordRow } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { UserBody } from '../../builtins/local-auth/record-kinds.js'
import { AuthManager } from '../auth-manager.js'
import { staticJwtSigningKey } from '../jwt-signing-key.js'
import { UserManager } from '../user-manager.js'

/** What the disk holds: JSON, which a retired item kind survives untyped. */
const STALE_BODY: UserBody = JSON.parse(
  JSON.stringify({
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
          { kind: 'feature', featureId: 'analytics.faces', effect: 'grant' },
        ],
      },
    ],
    createdAt: 1,
    updatedAt: 1,
  }),
)

function fakeUsersKind(): {
  readonly handle: RecordKindHandle<UserBody>
  readonly rows: Map<string, RecordRow<UserBody>>
} {
  const rows = new Map<string, RecordRow<UserBody>>([
    [
      'u1',
      {
        id: 'u1',
        deviceId: null,
        at: null,
        expiresAt: null,
        rev: 1,
        updatedAt: 1,
        data: STALE_BODY,
      },
    ],
  ])
  const unused = (): never => {
    throw new Error('not used')
  }
  const handle: RecordKindHandle<UserBody> = {
    name: 'users',
    get: async (id) => rows.get(id) ?? null,
    getMany: async (ids) => ids.flatMap((id) => rows.get(id) ?? []),
    getResolved: async (id) => rows.get(id) ?? null,
    put: async (input) => {
      const rev = (rows.get(input.id)?.rev ?? 0) + 1
      rows.set(input.id, {
        id: input.id,
        deviceId: null,
        at: null,
        expiresAt: null,
        rev,
        updatedAt: Date.now(),
        data: input.data,
      })
      return { rev }
    },
    putMany: async () => ({ count: 0 }),
    patch: async () => ({ rev: 1 }),
    delete: async (id) => rows.delete(id),
    deleteMany: async () => 0,
    query: async () => ({ records: [...rows.values()], nextCursor: null }),
    count: async () => rows.size,
    histogram: async () => [],
    aggregate: async () => [],
    deleteWhere: async () => 0,
    allocateId: async () => 1,
    txPut: unused,
    txPatch: unused,
    txDelete: unused,
  }
  return { handle, rows }
}

function manager(warn: (m: string) => void) {
  const { handle, rows } = fakeUsersKind()
  const auth = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('secret'))
  return { users: new UserManager({ usersKind: handle }, auth, { warn, info: vi.fn() }), rows }
}

const KEPT = [
  { kind: 'device', deviceId: 4 },
  { kind: 'feature', featureId: 'analytics.faces', effect: 'grant' },
]

describe('a stored grants row with a retired item kind', () => {
  it('drops only the retired item, keeps the device grant, and logs it with the user id', async () => {
    const warn = vi.fn()
    const { users } = manager(warn)
    const user = await users.findById('u1')
    expect(user?.scopes).toEqual([{ type: 'grants', items: KEPT }])
    expect(warn).toHaveBeenCalledTimes(1)
    const line = String(warn.mock.calls[0]?.[0])
    expect(line).toContain('u1')
    expect(line).toContain('media-library')
  })

  it('does not crash listAll either, and keeps the valid items', async () => {
    const { users } = manager(vi.fn())
    const all = await users.listAll()
    expect(all.map((u) => u.scopes)).toEqual([[{ type: 'grants', items: KEPT }]])
  })

  it('re-saving the user does not wipe the device grants', async () => {
    const { users, rows } = manager(vi.fn())
    await users.setLanguage('u1', 'it')
    expect(rows.get('u1')?.data.scopes).toEqual([{ type: 'grants', items: KEPT }])
  })
})
