/**
 * The `users` record handle the hub reads and writes a person through, over the
 * in-memory records engine and seeded with one row. It is the production
 * handle: a `put` is validated against the kind's schema, a `patch` is merged
 * (RFC 7396) without being validated. The seeded row is whatever JSON the spec
 * stored, so an item kind the schema does not know survives untyped, as on disk.
 */
import { type InMemoryStoredRow, makeInMemoryRecords } from '@dominevo/types'
import { vi } from 'vitest'
import { localAuthRecordKinds, type UserBody } from '../../../builtins/local-auth/record-kinds.js'
import { AuthManager } from '../../auth-manager.js'
import { staticJwtSigningKey } from '../../jwt-signing-key.js'
import { UserManager } from '../../user-manager.js'

/** What the disk holds: JSON, which an unknown item kind survives untyped. */
export function storedBody(body: Record<string, unknown>): UserBody {
  return JSON.parse(JSON.stringify(body))
}

export interface ManagerOverRow {
  readonly users: UserManager
  /** The stored rows, as the engine holds them. */
  readonly rows: ReadonlyMap<string, InMemoryStoredRow>
}

export async function managerOverRow(
  id: string,
  body: UserBody,
  warn: (message: string) => void = vi.fn(),
): Promise<ManagerOverRow> {
  const memory = makeInMemoryRecords('local-auth')
  await memory.records.declare(localAuthRecordKinds)
  const kind = localAuthRecordKinds.users.name
  memory.seed(kind, { id, data: { ...body } })
  const rows = memory.tables.get(kind)
  if (rows === undefined) throw new Error('the seeded users table is missing')
  const auth = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('secret'))
  const users = new UserManager(
    { usersKind: memory.records.kind(localAuthRecordKinds.users) },
    auth,
    { warn, info: vi.fn() },
  )
  return { users, rows }
}
