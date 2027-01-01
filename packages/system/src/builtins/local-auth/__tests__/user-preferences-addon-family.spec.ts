/**
 * The reserved `addon.` namespace family (D1350) against the REAL records engine: only the hub's
 * own write reaches it, it is outside the namespace limit, it answers a stale revision with
 * `conflict`, and it goes with the user like every other row.
 *
 * Disarm checks (each was run):
 *   - drop the reserved check in `put` / `delete` → the client writes and deletes an addon row;
 *   - count every namespace in the limit → the 32nd client namespace is refused;
 *   - drop the `baseRevision` comparison in `writeAddonValues` → the stale write is stored;
 *   - delete the row when the values become empty → the revision starts again at 1.
 */
import { createRecordsAccess, PREFERENCES_MAX_NAMESPACES } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { localAuthPreferencesRecordKinds } from '../preferences-record-kinds.js'
import { preferencesLimitReasonOf, UserPreferencesStore } from '../user-preferences-store.js'

async function storeWorld(): Promise<UserPreferencesStore> {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'local-auth',
    transport: world.transportFor('local-auth'),
    secrets: null,
  })
  await records.declare(localAuthPreferencesRecordKinds)
  return new UserPreferencesStore(records.kind(localAuthPreferencesRecordKinds['user-preferences']))
}

async function limitOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise
    return null
  } catch (error: unknown) {
    return preferencesLimitReasonOf(error)
  }
}

const set =
  (values: Record<string, unknown>) =>
  (current: Record<string, unknown>): Record<string, unknown> => ({ ...current, ...values })

describe('UserPreferencesStore — the addon family', () => {
  it('a client write and a client delete of an addon namespace are refused; the row stands', async () => {
    const store = await storeWorld()
    await store.writeAddonValues('user-a', 'media-library', { apply: set({ autoplay: false }) })

    expect(
      await limitOf(store.put('user-a', { namespace: 'addon.media-library', value: {} })),
    ).toBe('reserved-namespace')
    expect(await limitOf(store.put('user-a', { namespace: 'addon.other', value: { x: 1 } }))).toBe(
      'reserved-namespace',
    )
    expect(await limitOf(store.delete('user-a', 'addon.media-library'))).toBe('reserved-namespace')
    expect(await store.readAddonValues('user-a', 'media-library')).toEqual({
      revision: 1,
      values: { autoplay: false },
    })
  })

  it("serves the row to its owner's poll, and to nobody else", async () => {
    const store = await storeWorld()
    await store.writeAddonValues('user-a', 'media-library', {
      deviceId: 'phone',
      apply: set({ autoplay: false }),
    })
    const changed = await store.changedSince('user-a', {})
    expect(changed.rows).toMatchObject([
      { namespace: 'addon.media-library', revision: 1, updatedByDevice: 'phone' },
    ])
    expect((await store.changedSince('user-b', {})).rows).toEqual([])
    expect(await store.readAddonValues('user-b', 'media-library')).toEqual({
      revision: 0,
      values: {},
    })
  })

  it('is outside the namespace limit, in both directions', async () => {
    const store = await storeWorld()
    await store.writeAddonValues('user-a', 'media-library', { apply: set({ a: 1 }) })
    for (let i = 0; i < PREFERENCES_MAX_NAMESPACES; i += 1) {
      await store.put('user-a', { namespace: `viewer.n${i}`, value: {} })
    }
    expect(await limitOf(store.put('user-a', { namespace: 'viewer.extra', value: {} }))).toBe(
      'too-many-namespaces',
    )
    // At the limit, an addon row is still written.
    const written = await store.writeAddonValues('user-a', 'ai', { apply: set({ b: 2 }) })
    expect(written).toEqual({ status: 'saved', revision: 1, values: { b: 2 } })
  })

  it('answers a stale revision with conflict and the values held now, and stores nothing', async () => {
    const store = await storeWorld()
    await store.writeAddonValues('user-a', 'media-library', { apply: set({ size: 100 }) })
    await store.writeAddonValues('user-a', 'media-library', { apply: set({ size: 120 }) })
    const stale = await store.writeAddonValues('user-a', 'media-library', {
      baseRevision: 1,
      apply: set({ size: 50 }),
    })
    expect(stale).toEqual({ status: 'conflict', revision: 2, values: { size: 120 } })
    const fresh = await store.writeAddonValues('user-a', 'media-library', {
      baseRevision: 2,
      apply: set({ size: 50 }),
    })
    expect(fresh).toEqual({ status: 'saved', revision: 3, values: { size: 50 } })
  })

  it('keeps the row, and its revision count, when the values become empty', async () => {
    const store = await storeWorld()
    await store.writeAddonValues('user-a', 'media-library', { apply: set({ size: 100 }) })
    const emptied = await store.writeAddonValues('user-a', 'media-library', { apply: () => ({}) })
    expect(emptied).toEqual({ status: 'saved', revision: 2, values: {} })
    // A device that still holds revision 1 is told, not obeyed.
    const stale = await store.writeAddonValues('user-a', 'media-library', {
      baseRevision: 1,
      apply: set({ size: 50 }),
    })
    expect(stale.status).toBe('conflict')
  })

  it('a write that changes nothing stores nothing', async () => {
    const store = await storeWorld()
    await store.writeAddonValues('user-a', 'media-library', { apply: set({ size: 100 }) })
    const same = await store.writeAddonValues('user-a', 'media-library', {
      apply: set({ size: 100 }),
    })
    expect(same).toEqual({ status: 'saved', revision: 1, values: { size: 100 } })
  })

  it('goes with the user, and only with that user', async () => {
    const store = await storeWorld()
    await store.writeAddonValues('user-a', 'media-library', { apply: set({ marked: 'a' }) })
    await store.writeAddonValues('user-b', 'media-library', { apply: set({ marked: 'b' }) })
    expect(await store.wipeUser('user-a')).toBe(1)
    expect(await store.readAddonValues('user-a', 'media-library')).toEqual({
      revision: 0,
      values: {},
    })
    expect((await store.readAddonValues('user-b', 'media-library')).values).toEqual({
      marked: 'b',
    })
    // A restored row of a person who is gone is swept at boot.
    await store.writeAddonValues('user-gone', 'ai', { apply: set({ marked: 'gone' }) })
    expect(await store.wipeOrphans(new Set(['user-b']))).toBe(1)
    expect((await store.readAddonValues('user-gone', 'ai')).revision).toBe(0)
  })
})
