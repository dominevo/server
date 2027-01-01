/**
 * A person limited to the apps and functions granted by name keeps that limit
 * through every save that does not remove it on purpose.
 *
 *  - A save whose access leaves the item out is refused, with the person named.
 *  - The same save with `limitRemoved` goes through.
 *  - A save that carries the item, and an edit of anything else, keep it.
 *  - The stored row decides, as it is on disk and whatever the admin flag
 *    says: an unreadable item beside the limit changes nothing, and promoting the
 *    person and then writing an access without the item is refused too.
 *
 * Disarm (run): drop the limit check in `UserManager.update` → the two
 * "refused" cases fail.
 */
import type { UserScope } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { managerOverRow, storedBody } from './support/fake-users-kind.js'

const LIMIT = { kind: 'only-granted-features' } as const
const MEDIA = { kind: 'feature', featureId: 'app:media', effect: 'grant' } as const
const LIMITED: readonly UserScope[] = [{ type: 'grants', items: [LIMIT, MEDIA] }]
const WITHOUT_LIMIT: UserScope[] = [{ type: 'grants', items: [{ kind: 'all-devices' }, MEDIA] }]

function limited(extra: readonly unknown[] = []) {
  return managerOverRow(
    'u1',
    storedBody({
      username: 'kid',
      passwordHash: 'x',
      isAdmin: false,
      scopes: [{ type: 'grants', items: [LIMIT, MEDIA, ...extra] }],
      createdAt: 1,
      updatedAt: 1,
    }),
  )
}

const REFUSED = expect.objectContaining({ i18nCode: 'system.user-limit-would-be-removed' })

describe('a person limited to what is granted by name', () => {
  it('a save that leaves the limit out is refused and the row is untouched', async () => {
    const { users, rows } = await limited()
    await expect(
      users.update('u1', { isAdmin: false, scopes: WITHOUT_LIMIT }),
    ).rejects.toThrowError(REFUSED)
    expect(rows.get('u1')?.data['scopes']).toEqual(LIMITED)
  })

  it('the same save goes through when the limit is removed on purpose', async () => {
    const { users, rows } = await limited()
    await users.update('u1', { isAdmin: false, scopes: WITHOUT_LIMIT }, { limitRemoved: true })
    expect(rows.get('u1')?.data['scopes']).toEqual(WITHOUT_LIMIT)
  })

  it('a save that carries the limit, and an edit of anything else, keep it', async () => {
    const { users, rows } = await limited()
    const more: UserScope[] = [
      { type: 'grants', items: [LIMIT, MEDIA, { kind: 'device', deviceId: 7 }] },
    ]
    await users.update('u1', { scopes: more })
    expect(rows.get('u1')?.data['scopes']).toEqual(more)
    await users.rename('u1', 'kiddo', null)
    await users.setLanguage('u1', 'it')
    await users.resetPassword('u1', 'another-password')
    expect(rows.get('u1')?.data['scopes']).toEqual(more)
  })

  it('an access without the limit is refused after a promotion too', async () => {
    const { users, rows } = await limited()
    await users.update('u1', { isAdmin: true })
    await expect(users.update('u1', { isAdmin: true, scopes: [] })).rejects.toThrowError(REFUSED)
    expect(rows.get('u1')?.data['scopes']).toEqual(LIMITED)
    await users.update('u1', { isAdmin: true, scopes: [] }, { limitRemoved: true })
    expect(rows.get('u1')?.data['scopes']).toEqual([])
  })

  it('an unreadable item beside the limit changes nothing: the stored limit is what is judged', async () => {
    const later = { kind: 'limit-from-a-later-server' }
    const { users, rows } = await limited([later])
    await expect(users.update('u1', { scopes: WITHOUT_LIMIT })).rejects.toThrowError(REFUSED)
    expect(rows.get('u1')?.data['scopes']).toEqual([
      { type: 'grants', items: [LIMIT, MEDIA, later] },
    ])
    await users.update('u1', { scopes: [...LIMITED] })
    expect(rows.get('u1')?.data['scopes']).toEqual(LIMITED)
  })

  it('a person without the limit is saved as before', async () => {
    const { users, rows } = await managerOverRow(
      'u1',
      storedBody({
        username: 'ann',
        passwordHash: 'x',
        isAdmin: false,
        scopes: WITHOUT_LIMIT,
        createdAt: 1,
        updatedAt: 1,
      }),
    )
    await users.update('u1', { scopes: [{ type: 'grants', items: [] }] })
    expect(rows.get('u1')?.data['scopes']).toEqual([{ type: 'grants', items: [] }])
  })
})
