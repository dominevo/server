/**
 * A `users` record handle over a Map, seeded with one row: the shape the hub
 * reads a person through. What the row holds is whatever JSON the spec stored,
 * so an item kind the schema does not know survives untyped, as on disk.
 */
import type { RecordKindHandle, RecordRow } from '@dominevo/types'
import { vi } from 'vitest'
import type { UserBody } from '../../../builtins/local-auth/record-kinds.js'
import { AuthManager } from '../../auth-manager.js'
import { staticJwtSigningKey } from '../../jwt-signing-key.js'
import { UserManager } from '../../user-manager.js'

export interface FakeUsersKind {
  readonly handle: RecordKindHandle<UserBody>
  readonly rows: Map<string, RecordRow<UserBody>>
}

/** What the disk holds: JSON, which an unknown item kind survives untyped. */
export function storedBody(body: Record<string, unknown>): UserBody {
  return JSON.parse(JSON.stringify(body))
}

export function fakeUsersKind(id: string, body: UserBody): FakeUsersKind {
  const rows = new Map<string, RecordRow<UserBody>>([
    [id, { id, deviceId: null, at: null, expiresAt: null, rev: 1, updatedAt: 1, data: body }],
  ])
  const unused = (): never => {
    throw new Error('not used')
  }
  const handle: RecordKindHandle<UserBody> = {
    name: 'users',
    get: async (rowId) => rows.get(rowId) ?? null,
    getMany: async (ids) => ids.flatMap((rowId) => rows.get(rowId) ?? []),
    getResolved: async (rowId) => rows.get(rowId) ?? null,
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
    delete: async (rowId) => rows.delete(rowId),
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

export interface ManagerOverRow {
  readonly users: UserManager
  readonly rows: Map<string, RecordRow<UserBody>>
}

export function managerOverRow(
  id: string,
  body: UserBody,
  warn: (message: string) => void = vi.fn(),
): ManagerOverRow {
  const { handle, rows } = fakeUsersKind(id, body)
  const auth = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('secret'))
  return { users: new UserManager({ usersKind: handle }, auth, { warn, info: vi.fn() }), rows }
}
