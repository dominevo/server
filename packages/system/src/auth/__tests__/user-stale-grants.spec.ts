/**
 * A stored grants row is read item by item, and an item this reader cannot
 * read never widens the person.
 *
 *  - The retired per-addon `app` item (planning#921) only ever granted: it
 *    alone is dropped, the valid items (the device grants) are kept, so a
 *    re-save of the user cannot wipe them.
 *  - Any other item the reader does not know may be a limit: the row reads as
 *    "only what is granted by name" with nothing granted, so the person holds
 *    no feature until their access is saved again, and a write that does not
 *    replace the access changes its own fields and leaves the access as it is.
 *
 * Driven through the production path: a `usersKind` record handle, the same
 * `rowToUser` read the hub runs.
 *
 * Disarm (run): treat every unreadable item like the retired one (drop it,
 * keep the rest) → "holds no feature" fails; drop the stored-row check in
 * `write` → the "writes its own fields" cases fail; make the reader empty the row for the
 * retired item too → "keeps the device grant" fails.
 */
import {
  accessOfUser,
  appRootId,
  type FeatureCatalog,
  resolveEffectiveFeatures,
  type UserRecord,
} from '@dominevo/types'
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

const LIMIT_ALONE = [{ type: 'grants', items: [{ kind: 'only-granted-features' }] }]

/** Everything here is a viewer default, so only a limit can take it from a viewer. */
const label = (key: string) => ({ key, fallback: key })
const CATALOG: FeatureCatalog = [
  {
    id: appRootId('media'),
    app: 'media',
    label: label('media'),
    defaultRoles: ['admin', 'viewer'],
    kind: 'app-root',
    addonId: 'media-addon',
  },
  {
    id: 'media.library',
    app: 'media',
    label: label('library'),
    defaultRoles: ['admin', 'viewer'],
    kind: 'feature',
    addonId: 'media-addon',
  },
]

function featuresOf(user: Pick<UserRecord, 'isAdmin' | 'scopes'> | null): readonly string[] {
  if (user === null) throw new Error('no such user')
  const held = resolveEffectiveFeatures({
    catalog: CATALOG,
    roleOverrides: {},
    access: accessOfUser(user),
  })
  return [...held].sort()
}

function stale(
  items: readonly unknown[],
  warn: (m: string) => void = vi.fn(),
  person: Record<string, unknown> = {},
) {
  return managerOverRow(
    'u1',
    storedBody({ ...PERSON, scopes: [{ type: 'grants', items }], ...person }),
    warn,
  )
}

type Users = Awaited<ReturnType<typeof stale>>['users']

describe('a stored grants row with a retired item kind', () => {
  it('drops only the retired item, keeps the device grant, and logs it with the user id', async () => {
    const warn = vi.fn()
    const { users } = await stale(RETIRED_ITEMS, warn)
    const user = await users.findById('u1')
    expect(user?.scopes).toEqual([{ type: 'grants', items: KEPT }])
    expect(warn).toHaveBeenCalledTimes(1)
    const line = String(warn.mock.calls[0]?.[0])
    expect(line).toContain('u1')
    expect(line).toContain('media-library')
  })

  it('does not crash listAll either, and keeps the valid items', async () => {
    const { users } = await stale(RETIRED_ITEMS)
    const all = await users.listAll()
    expect(all.map((u) => u.scopes)).toEqual([[{ type: 'grants', items: KEPT }]])
  })

  it('re-saving the user does not wipe the device grants', async () => {
    const { users, rows } = await stale(RETIRED_ITEMS)
    await users.setLanguage('u1', 'it')
    expect(rows.get('u1')?.data['scopes']).toEqual([{ type: 'grants', items: KEPT }])
  })
})

describe('a stored grants row with an item the reader does not know', () => {
  it('the person holds no feature, and the read is logged with the user id and the item', async () => {
    const warn = vi.fn()
    const { users } = await stale(UNKNOWN_ITEMS, warn)
    const user = await users.findById('u1')
    expect(featuresOf(user)).toEqual([])
    expect(user?.scopes).toEqual(LIMIT_ALONE)
    expect((await users.listAll()).map((u) => u.scopes)).toEqual([LIMIT_ALONE])
    const line = String(warn.mock.calls[0]?.[0])
    expect(line).toContain('u1')
    expect(line).toContain('limit-from-a-later-server')
  })

  it('a viewer with no items holds the viewer defaults, which is what the case above excludes', async () => {
    const { users } = await stale([])
    expect(featuresOf(await users.findById('u1'))).toEqual(['app:media', 'media.library'])
  })

  it.each<[string, Record<string, unknown>, (u: Users) => Promise<unknown>, object]>([
    ['disable', {}, (u) => u.setDisabled('u1', true, 'someone-else'), { disabled: true }],
    ['rename', {}, (u) => u.rename('u1', 'anna', null), { username: 'anna' }],
    [
      'profile change',
      { email: 'ann@example.com' },
      (u) => u.setProfile('u1', { email: null, displayName: 'Ann' }),
      { displayName: 'Ann' },
    ],
    ['language change', {}, (u) => u.setLanguage('u1', 'it'), { language: 'it' }],
    ['admin-flag change', {}, (u) => u.update('u1', { isAdmin: true }), { isAdmin: true }],
    ['break-glass repair', { isAdmin: true }, (u) => u.repairBreakGlass(), { breakGlass: true }],
  ])('a %s writes its own fields and leaves the access as stored', async (_n, person, write, changed) => {
    const later = { fieldFromALaterServer: 'kept-on-disk' }
    const { users, rows } = await stale(UNKNOWN_ITEMS, vi.fn(), { ...person, ...later })
    await write(users)
    expect(rows.get('u1')?.data).toMatchObject(later)
    expect(rows.get('u1')?.rev).toBe(2)
    expect(rows.get('u1')?.data).toMatchObject(changed)
    expect(rows.get('u1')?.data['scopes']).toEqual([{ type: 'grants', items: UNKNOWN_ITEMS }])
  })

  it('a password reset writes the new hash and leaves the access as stored', async () => {
    const { users, rows } = await stale(UNKNOWN_ITEMS)
    await users.resetPassword('u1', 'another-password')
    expect(rows.get('u1')?.data['passwordHash']).not.toBe(PERSON.passwordHash)
    expect(rows.get('u1')?.data['scopes']).toEqual([{ type: 'grants', items: UNKNOWN_ITEMS }])
  })

  it('a cleared language is removed from the row, the access left as stored', async () => {
    const { users, rows } = await stale(UNKNOWN_ITEMS, vi.fn(), { language: 'it' })
    await users.setLanguage('u1', null)
    expect(rows.get('u1')?.data).not.toHaveProperty('language')
    expect((await users.findById('u1'))?.language).toBeUndefined()
    expect(rows.get('u1')?.data['scopes']).toEqual([{ type: 'grants', items: UNKNOWN_ITEMS }])
  })

  it('saving the access again replaces the row, and the person holds what was saved', async () => {
    const { users, rows } = await stale(UNKNOWN_ITEMS)
    const repaired = [
      { type: 'grants' as const, items: [{ kind: 'device' as const, deviceId: 4 }] },
    ]
    await users.update('u1', { scopes: repaired })
    expect(rows.get('u1')?.data['scopes']).toEqual(repaired)
    expect((await users.findById('u1'))?.scopes).toEqual(repaired)
  })
})
