/**
 * The generic `sharing` store against the REAL records engine.
 *
 * Disarm checks (each was run):
 *   - drop the owner/admin check in `assertMayManage` → `grant by non-owner non-admin refused`
 *     fails;
 *   - key the record id without the user → `grant twice is idempotent` / revoke cases fail;
 *   - return every row from `listSharedWithMe` → the caller-only case fails.
 */
import { createRecordsAccess, readErrorI18n } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { sharingRecordKinds } from '../sharing-record-kinds.js'
import { type ShareOwnerResolvers, SharingStore } from '../sharing-store.js'

const ADMIN = { userId: 'root', isAdmin: true } as const
const ALICE = { userId: 'alice', isAdmin: false } as const
const BOB = { userId: 'bob', isAdmin: false } as const
const DEVICE = { kind: 'device', id: '7' } as const

async function world(
  owners: Readonly<Record<string, string>> = { '7': 'alice' },
  extra: { readonly resolvers?: ShareOwnerResolvers; readonly warn?: (m: string) => void } = {},
) {
  const w = makeRecordsWorld()
  await w.provider.init()
  const records = createRecordsAccess({
    owner: 'local-auth',
    transport: w.transportFor('local-auth'),
    secrets: null,
  })
  await records.declare(sharingRecordKinds)
  let clock = 1_000
  const store = new SharingStore(records.kind(sharingRecordKinds['sharing-grants']), {
    now: () => ++clock,
    owners: extra.resolvers ?? { device: async (id) => owners[id] ?? null },
    ...(extra.warn !== undefined ? { logger: { warn: extra.warn } } : {}),
  })
  return store
}

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (error: unknown) {
    return readErrorI18n(error)?.code ?? 'untyped'
  }
}

describe('SharingStore', () => {
  it('grant by owner succeeds', async () => {
    const store = await world()
    const g = await store.grant(ALICE, { resource: DEVICE, userId: 'bob' })
    expect(g).toEqual({ resource: DEVICE, userId: 'bob', grantedBy: 'alice', grantedAt: 1_001 })
    expect((await store.grantsFor('device', '7')).map((r) => r.userId)).toEqual(['bob'])
  })

  it('grant by non-owner non-admin refused with system.sharing-not-owner', async () => {
    const store = await world()
    expect(await codeOf(store.grant(BOB, { resource: DEVICE, userId: 'carol' }))).toBe(
      'system.sharing-not-owner',
    )
    expect(await store.listGrants(ADMIN, DEVICE)).toEqual([])
  })

  it('an admin may grant, and is the only one for a resource with no owner', async () => {
    const store = await world({})
    expect(await codeOf(store.grant(ALICE, { resource: DEVICE, userId: 'bob' }))).toBe(
      'system.sharing-not-owner',
    )
    const g = await store.grant(ADMIN, { resource: DEVICE, userId: 'bob' })
    expect(g.grantedBy).toBe('root')
  })

  it('a kind with no resolver is admin-only', async () => {
    const store = await world()
    const target = { kind: 'notification-target', id: 'n1' } as const
    expect(await codeOf(store.grant(ALICE, { resource: target, userId: 'bob' }))).toBe(
      'system.sharing-not-owner',
    )
    await store.grant(ADMIN, { resource: target, userId: 'bob' })
  })

  it('grant to self refused', async () => {
    const store = await world()
    expect(await codeOf(store.grant(ALICE, { resource: DEVICE, userId: 'alice' }))).toBe(
      'system.sharing-self',
    )
    // an admin granting to the owner is the same nonsense
    expect(await codeOf(store.grant(ADMIN, { resource: DEVICE, userId: 'alice' }))).toBe(
      'system.sharing-self',
    )
    // and an admin sharing with themselves
    expect(await codeOf(store.grant(ADMIN, { resource: DEVICE, userId: 'root' }))).toBe(
      'system.sharing-self',
    )
  })

  it('grant twice is idempotent (one row)', async () => {
    const store = await world()
    const first = await store.grant(ALICE, { resource: DEVICE, userId: 'bob' })
    const second = await store.grant(ALICE, { resource: DEVICE, userId: 'bob' })
    expect(second).toEqual(first)
    expect(await store.listGrants(ALICE, DEVICE)).toHaveLength(1)
  })

  it('revoke returns removed:false when absent, true then false after a grant', async () => {
    const store = await world()
    expect(await store.revoke(ALICE, { resource: DEVICE, userId: 'bob' })).toEqual({
      removed: false,
    })
    await store.grant(ALICE, { resource: DEVICE, userId: 'bob' })
    expect(await store.revoke(ALICE, { resource: DEVICE, userId: 'bob' })).toEqual({
      removed: true,
    })
    expect(await store.grantsFor('device', '7')).toEqual([])
    expect(await store.revoke(ALICE, { resource: DEVICE, userId: 'bob' })).toEqual({
      removed: false,
    })
  })

  it('revoke by a non-owner is refused and leaves the grant', async () => {
    const store = await world()
    await store.grant(ALICE, { resource: DEVICE, userId: 'bob' })
    expect(await codeOf(store.revoke(BOB, { resource: DEVICE, userId: 'bob' }))).toBe(
      'system.sharing-not-owner',
    )
    expect(await store.grantsFor('device', '7')).toHaveLength(1)
  })

  it('listSharedWithMe returns only caller rows', async () => {
    const store = await world({ '7': 'alice', '8': 'alice' })
    await store.grant(ALICE, { resource: DEVICE, userId: 'bob' })
    await store.grant(ALICE, { resource: { kind: 'device', id: '8' }, userId: 'carol' })
    const mine = await store.listSharedWithMe(BOB)
    expect(mine.map((g) => `${g.resource.id}->${g.userId}`)).toEqual(['7->bob'])
    expect(await store.resourcesSharedWith('bob', 'device')).toEqual(['7'])
    expect(await store.resourcesSharedWith('bob', 'notification-target')).toEqual([])
    expect(await store.resourcesSharedWith('nobody', 'device')).toEqual([])
  })

  it('a resource id with separators does not collide with another', async () => {
    const store = await world({ 'a:b': 'alice', a: 'alice' })
    await store.grant(ALICE, { resource: { kind: 'device', id: 'a:b' }, userId: 'bob' })
    expect(await store.grantsFor('device', 'a')).toEqual([])
    expect(await store.grantsFor('device', 'a:b')).toHaveLength(1)
  })

  it('a grant to a user that does not exist is refused', async () => {
    const store = await world()
    store.setUserExists(async (id) => id === 'bob')
    expect(await codeOf(store.grant(ALICE, { resource: DEVICE, userId: 'ghost' }))).toBe(
      'system.user-not-found',
    )
    await store.grant(ALICE, { resource: DEVICE, userId: 'bob' })
  })

  it('wipeUser removes only the incoming grants of that user', async () => {
    const store = await world({ '7': 'alice', '8': 'alice' })
    await store.grant(ALICE, { resource: DEVICE, userId: 'bob' })
    await store.grant(ALICE, { resource: { kind: 'device', id: '8' }, userId: 'bob' })
    await store.grant(ALICE, { resource: DEVICE, userId: 'carol' })
    expect(await store.wipeUser('bob')).toBe(2)
    expect(await store.resourcesSharedWith('bob', 'device')).toEqual([])
    expect((await store.grantsFor('device', '7')).map((g) => g.userId)).toEqual(['carol'])
    expect(await store.wipeUser('bob')).toBe(0)
  })

  it('the owner comes from the resolver of the kind, per kind', async () => {
    const seen: string[] = []
    const store = await world(
      {},
      {
        resolvers: {
          'notification-target': async (id) => {
            seen.push(id)
            return id === 'n1' ? 'alice' : null
          },
        },
      },
    )
    const mine = { kind: 'notification-target', id: 'n1' } as const
    const other = { kind: 'notification-target', id: 'n2' } as const
    await store.grant(ALICE, { resource: mine, userId: 'bob' })
    expect(await codeOf(store.grant(ALICE, { resource: other, userId: 'bob' }))).toBe(
      'system.sharing-not-owner',
    )
    // a kind the map does not name has no owner
    expect(await codeOf(store.grant(ALICE, { resource: DEVICE, userId: 'bob' }))).toBe(
      'system.sharing-not-owner',
    )
    expect(seen).toEqual(['n1', 'n2'])
  })

  it('a resolver that throws makes nobody an owner and is logged', async () => {
    const warn = vi.fn()
    const store = await world(
      {},
      {
        warn,
        resolvers: {
          device: async () => {
            throw new Error('device-manager down')
          },
        },
      },
    )
    expect(await codeOf(store.grant(ALICE, { resource: DEVICE, userId: 'bob' }))).toBe(
      'system.sharing-not-owner',
    )
    expect(warn).toHaveBeenCalledOnce()
    expect(String(warn.mock.calls[0]?.[0])).toContain('device-manager down')
    // an admin still administers it
    await store.grant(ADMIN, { resource: DEVICE, userId: 'bob' })
  })
})

describe('SharingStore: the level of a dashboard grant', () => {
  const BOARD = { kind: 'dashboard', id: 'board0001' } as const
  const boards = () =>
    world({}, { resolvers: { dashboard: async (id) => (id === BOARD.id ? 'alice' : null) } })

  it('is required for a dashboard and refused for the other kinds', async () => {
    const store = await boards()
    expect(await codeOf(store.grant(ALICE, { resource: BOARD, userId: 'bob' }))).toBe(
      'system.sharing-level-required',
    )
    const devices = await world()
    expect(
      await codeOf(devices.grant(ALICE, { resource: DEVICE, userId: 'bob', level: 'view' })),
    ).toBe('system.sharing-level-refused')
    expect(await devices.grantsFor('device', '7')).toEqual([])
  })

  it('a second grant replaces the level and keeps one grant', async () => {
    const store = await boards()
    await store.grant(ALICE, { resource: BOARD, userId: 'bob', level: 'edit' })
    expect(
      await store.grant(ALICE, { resource: BOARD, userId: 'bob', level: 'view' }),
    ).toMatchObject({ level: 'view' })
    expect((await store.grantsFor('dashboard', BOARD.id)).map((g) => g.level)).toEqual(['view'])
  })

  it('only the owner or an administrator changes it, never somebody it is shared with', async () => {
    const store = await boards()
    await store.grant(ALICE, { resource: BOARD, userId: 'bob', level: 'edit' })
    expect(
      await codeOf(store.grant(BOB, { resource: BOARD, userId: 'carol', level: 'view' })),
    ).toBe('system.sharing-not-owner')
  })

  it('a dashboard that does not exist cannot be shared, not even by an administrator', async () => {
    const store = await boards()
    expect(
      await codeOf(
        store.grant(ADMIN, {
          resource: { kind: 'dashboard', id: 'nosuch001' },
          userId: 'bob',
          level: 'view',
        }),
      ),
    ).toBe('system.sharing-dashboard-not-found')
  })
})
