import { type IScopedLogger, NetHostSchema, NetKnownHostSchema } from '@dominevo/types'
import { z } from 'zod'
import type { StateCell } from '../state-cell.js'
import { StoredShareSchema } from './share-migration.js'
import type { StoredIdentity } from './identity-vault.js'

/**
 * The stored shape of a host or a pin BEFORE ownership existed: no `ownerUserId`. The cells are
 * read with this tolerant schema, because a strict one would fail a legacy row and the durable
 * state falls back to empty on a parse error — and the next write would wipe the rows (D1170).
 */
export const StoredHostSchema = NetHostSchema.extend({
  ownerUserId: z.string().min(1).optional(),
  shares: z.array(StoredShareSchema).readonly(),
})
export type StoredHost = z.infer<typeof StoredHostSchema>
export const StoredKnownHostSchema = NetKnownHostSchema.extend({
  ownerUserId: z.string().min(1).optional(),
})
export type StoredKnownHost = z.infer<typeof StoredKnownHostSchema>

interface MaybeOwned {
  readonly ownerUserId?: string | undefined
}
type Owned<T extends MaybeOwned> = T & { readonly ownerUserId: string }

function isOwned<T extends MaybeOwned>(row: T): row is Owned<T> {
  return row.ownerUserId !== undefined
}

/**
 * The rows that have an owner, read and written as owned rows. A row with none is invisible
 * (fail closed) and is kept untouched on every write, until the migration claims it.
 */
export function ownedView<T extends MaybeOwned>(
  cell: StateCell<readonly T[]>,
): StateCell<readonly Owned<T>[]> {
  return {
    get: async () => (await cell.get()).filter(isOwned),
    update: async (fn) => {
      await cell.update((prev) => {
        const unowned = prev.filter((row) => !isOwned(row))
        return [...unowned, ...fn(prev.filter(isOwned))]
      })
    },
  }
}

/** A user as the migration reads it from `userManagement.listUsers`. */
export interface MigrationUser {
  readonly id: string
  readonly isAdmin: boolean
  readonly breakGlass: boolean
  readonly disabled: boolean
  readonly createdAt: number
}

/**
 * The administrator who inherits every record created before ownership: the break-glass
 * admin, else the earliest-created enabled admin (ties by id). Deterministic: the same users
 * always give the same owner. `null` when no enabled administrator exists.
 */
export function chooseMigrationOwner(users: readonly MigrationUser[]): string | null {
  const admins = users.filter((u) => u.isAdmin && !u.disabled)
  const ordered = [...admins].toSorted(
    (a, b) =>
      Number(b.breakGlass) - Number(a.breakGlass) ||
      a.createdAt - b.createdAt ||
      a.id.localeCompare(b.id),
  )
  return ordered[0]?.id ?? null
}

export interface OwnershipCells {
  readonly hosts: StateCell<readonly StoredHost[]>
  readonly knownHosts: StateCell<readonly StoredKnownHost[]>
  readonly identities: StateCell<readonly StoredIdentity[]>
}

export interface OwnershipCounts {
  readonly hosts: number
  readonly knownHosts: number
  readonly identities: number
}

async function claim<T extends MaybeOwned>(
  cell: StateCell<readonly T[]>,
  owner: string,
): Promise<number> {
  let claimed = 0
  await cell.update((prev) =>
    prev.map((row) => {
      if (isOwned(row)) return row
      claimed += 1
      return { ...row, ownerUserId: owner }
    }),
  )
  return claimed
}

/** How many rows have no owner yet. */
export async function countUnowned(cells: OwnershipCells): Promise<number> {
  const [hosts, pins, identities] = await Promise.all([
    cells.hosts.get(),
    cells.knownHosts.get(),
    cells.identities.get(),
  ])
  return [...hosts, ...pins, ...identities].filter((row) => !isOwned(row)).length
}

/**
 * Every record created before ownership becomes the chosen administrator's. Idempotent: a
 * claimed row is never touched again, and a run with nothing to claim logs nothing. One line
 * with the counts when it did work (D391).
 */
export async function claimUnownedRecords(
  cells: OwnershipCells,
  owner: string,
  logger: IScopedLogger,
): Promise<OwnershipCounts> {
  const counts: OwnershipCounts = {
    hosts: await claim(cells.hosts, owner),
    knownHosts: await claim(cells.knownHosts, owner),
    identities: await claim(cells.identities, owner),
  }
  if (counts.hosts + counts.knownHosts + counts.identities > 0)
    logger.info('net-tools: records created before ownership now belong to the administrator', {
      meta: { ownerUserId: owner, ...counts },
    })
  return counts
}
