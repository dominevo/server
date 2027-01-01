/**
 * A stored grants row is read item by item, and an item this reader cannot
 * read never widens the person.
 *
 *  - The retired per-addon `app` item (planning#921) only ever granted: it
 *    alone is dropped, the valid items (the device grants) are kept, so a
 *    re-save of the user cannot wipe them.
 *  - Any other item the reader does not know may be a limit: the person holds
 *    nothing until their access is saved again, and a write that does not
 *    replace the access leaves the stored row as it is.
 *
 * Driven through the production path: a `usersKind` record handle, the same
 * `rowToUser` read the hub runs.
 *
 * Disarm (run): treat every unreadable item like the retired one (drop it,
 * keep the rest) → "holds nothing" fails; drop the stored-row check in
 * `write` → "is not rewritten" fails; make the reader empty the row for the
 * retired item too → "keeps the device grant" fails.
 */
import { describe, expect, it, vi } from 'vitest'
import { managerOverRow, storedBody } from './support/fake-users-kind.js'

const PERSON = { username: 'ann', passwordHash: 'x', isAdmin: false, createdAt: 1, updatedAt: 1 }

const RETIRED_ITEMS = [
  { kind: 'device', deviceId: 4 },
  { kind: 'app', addonId: 'media-library' },
  { kind: 'feature', featureId: 'analytics.faces', effect: 'grant' },
]
const KEPT = [
  { kind: 'device', deviceId: 4 },
  { kind: 'feature', featureId: 'analytics.faces', effect: 'grant' },
]
/** A row a later server wrote: it limits the person with an item this reader has never seen. */
const UNKNOWN_ITEMS = [
  { kind: 'all-devices' },
  { kind: 'feature', featureId: 'app:media', effect: 'grant' },
  { kind: 'limit-from-a-later-server', marker: 'kept-on-disk' },
]

function stale(items: readonly unknown[], warn: (m: string) => void = vi.fn()) {
  return managerOverRow('u1', storedBody({ ...PERSON, scopes: [{ type: 'grants', items }] }), warn)
}

describe('a stored grants row with a retired item kind', () => {
  it('drops only the retired item, keeps the device grant, and logs it with the user id', async () => {
    const warn = vi.fn()
    const { users } = stale(RETIRED_ITEMS, warn)
    const user = await users.findById('u1')
    expect(user?.scopes).toEqual([{ type: 'grants', items: KEPT }])
    expect(warn).toHaveBeenCalledTimes(1)
    const line = String(warn.mock.calls[0]?.[0])
    expect(line).toContain('u1')
    expect(line).toContain('media-library')
  })

  it('does not crash listAll either, and keeps the valid items', async () => {
    const { users } = stale(RETIRED_ITEMS)
    const all = await users.listAll()
    expect(all.map((u) => u.scopes)).toEqual([[{ type: 'grants', items: KEPT }]])
  })

  it('re-saving the user does not wipe the device grants', async () => {
    const { users, rows } = stale(RETIRED_ITEMS)
    await users.setLanguage('u1', 'it')
    expect(rows.get('u1')?.data.scopes).toEqual([{ type: 'grants', items: KEPT }])
  })
})

describe('a stored grants row with an item the reader does not know', () => {
  it('the person holds nothing, and the read is logged with the user id and the item', async () => {
    const warn = vi.fn()
    const { users } = stale(UNKNOWN_ITEMS, warn)
    expect((await users.findById('u1'))?.scopes).toEqual([{ type: 'grants', items: [] }])
    expect((await users.listAll()).map((u) => u.scopes)).toEqual([[{ type: 'grants', items: [] }]])
    const line = String(warn.mock.calls[0]?.[0])
    expect(line).toContain('u1')
    expect(line).toContain('limit-from-a-later-server')
  })

  it.each([
    ['a language change', (u: ReturnType<typeof stale>['users']) => u.setLanguage('u1', 'it')],
    ['a rename', (u: ReturnType<typeof stale>['users']) => u.rename('u1', 'anna', null)],
    ['an admin-flag update', (u: ReturnType<typeof stale>['users']) => u.update('u1', {})],
  ])('the stored row is not rewritten without it by %s', async (_name, write) => {
    const { users, rows } = stale(UNKNOWN_ITEMS)
    await write(users)
    expect(rows.get('u1')?.rev).toBe(2)
    expect(rows.get('u1')?.data.scopes).toEqual([{ type: 'grants', items: UNKNOWN_ITEMS }])
  })

  it('saving the access again replaces the row, and the person holds what was saved', async () => {
    const { users, rows } = stale(UNKNOWN_ITEMS)
    const repaired = [
      { type: 'grants' as const, items: [{ kind: 'device' as const, deviceId: 4 }] },
    ]
    await users.update('u1', { scopes: repaired })
    expect(rows.get('u1')?.data.scopes).toEqual(repaired)
    expect((await users.findById('u1'))?.scopes).toEqual(repaired)
  })
})
