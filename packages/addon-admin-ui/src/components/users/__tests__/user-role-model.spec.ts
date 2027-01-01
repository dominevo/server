/**
 * The role modal's decisions about what it SAVES (D1130).
 *
 *  - "All devices" is the `all-devices` item; "Only these devices" is one `device` item per
 *    picked id, and zero ids cannot be saved;
 *  - switching mode keeps the picked ids;
 *  - each ticked app is one `app` item;
 *  - an admin saves `{ kind: 'admin' }`.
 */
import { describe, expect, it } from 'vitest'

import {
  draftFromUser,
  invalidReasonOf,
  saveRequestOf,
  withMode,
  withPickedIds,
  withFeatureChoice,
  withRole,
} from '../user-role-model'

describe('draftFromUser', () => {
  it('reads an admin as Admin', () => {
    const d = draftFromUser({ isAdmin: true, scopes: [] })
    expect(d.role).toBe('admin')
    expect(d.unconfigured).toBe(false)
  })

  it('reads all-devices plus a feature item and carries the feature through a Save', () => {
    const d = draftFromUser({
      isAdmin: false,
      scopes: [
        {
          type: 'grants',
          items: [
            { kind: 'all-devices' },
            { kind: 'feature', featureId: 'media.library', effect: 'grant' },
          ],
        },
      ],
    })
    expect(d.mode).toBe('all')
    expect(d.featureItems).toEqual([
      { kind: 'feature', featureId: 'media.library', effect: 'grant' },
    ])
    expect(saveRequestOf(d)?.access).toEqual({
      kind: 'grants',
      items: [
        { kind: 'all-devices' },
        { kind: 'feature', featureId: 'media.library', effect: 'grant' },
      ],
    })
  })

  it('reads device items as "only" with those ids', () => {
    const d = draftFromUser({
      isAdmin: false,
      scopes: [
        {
          type: 'grants',
          items: [
            { kind: 'device', deviceId: 1 },
            { kind: 'device', deviceId: 2 },
          ],
        },
      ],
    })
    expect(d.mode).toBe('only')
    expect(d.pickedIds).toEqual([1, 2])
  })

  it('opens a person without a grants row as unconfigured', () => {
    const d = draftFromUser({
      isAdmin: false,
      scopes: [{ type: 'category', target: 'device', access: ['view'] }],
    })
    expect(d.role).toBe('viewer')
    expect(d.unconfigured).toBe(true)
  })
})

describe('mode switch', () => {
  it('keeps the picked ids and saves them as device items', () => {
    const all = withPickedIds(draftFromUser({ isAdmin: false, scopes: [] }), [2, 1, 2])
    const only = withMode(all, 'only')
    expect(only.pickedIds).toEqual([2, 1])
    expect(saveRequestOf(only)?.access).toEqual({
      kind: 'grants',
      items: [
        { kind: 'device', deviceId: 2 },
        { kind: 'device', deviceId: 1 },
      ],
    })
    expect(withMode(only, 'all').pickedIds).toEqual([2, 1])
  })

  it('"only" with zero ids cannot be saved', () => {
    const only = withMode(draftFromUser({ isAdmin: false, scopes: [] }), 'only')
    expect(invalidReasonOf(only)).toBe('no-allowed-device')
    expect(saveRequestOf(only)).toBeNull()
    expect(invalidReasonOf(withPickedIds(only, [3]))).toBeNull()
  })
})

describe('role switch', () => {
  it('Admin saves isAdmin with the admin access; switching back restores the grants', () => {
    const viewer = draftFromUser({
      isAdmin: false,
      scopes: [{ type: 'grants', items: [{ kind: 'device', deviceId: 3 }] }],
    })
    expect(saveRequestOf(withRole(viewer, 'admin'))).toEqual({
      isAdmin: true,
      access: { kind: 'admin' },
    })
    expect(saveRequestOf(withRole(withRole(viewer, 'admin'), 'viewer'))?.access).toEqual({
      kind: 'grants',
      items: [{ kind: 'device', deviceId: 3 }],
    })
  })
})

describe('feature items round-trip', () => {
  const items = [
    { kind: 'device', deviceId: 3 },
    { kind: 'device', deviceId: 9 },
    { kind: 'feature', featureId: 'analytics.faces', effect: 'grant' },
    { kind: 'feature', featureId: 'app:viewer', effect: 'revoke' },
    { kind: 'feature', featureId: 'removed.addon', effect: 'grant' },
  ] as const

  it('a user with feature and device items, saved unchanged, keeps equal items', () => {
    const d = draftFromUser({
      isAdmin: false,
      scopes: [{ type: 'grants', items: [...items] }],
    })
    expect(saveRequestOf(d)?.access).toEqual({
      kind: 'grants',
      items: [...items],
    })
  })

  it('a feature choice changes only that feature', () => {
    const d = draftFromUser({
      isAdmin: false,
      scopes: [{ type: 'grants', items: [...items] }],
    })
    const next = withFeatureChoice(d, 'analytics.faces', 'default')
    expect(saveRequestOf(next)?.access).toEqual({
      kind: 'grants',
      items: items.filter((i) => !(i.kind === 'feature' && i.featureId === 'analytics.faces')),
    })
  })
})

describe('a person limited to the apps granted by name', () => {
  const scopes = [
    {
      type: 'grants' as const,
      items: [
        { kind: 'all-devices' as const },
        { kind: 'only-granted-features' as const },
        { kind: 'feature' as const, featureId: 'app:media', effect: 'grant' as const },
      ],
    },
  ]

  it('keeps the limit through a Save that changes the devices', () => {
    const saved = saveRequestOf(
      withPickedIds(withMode(draftFromUser({ isAdmin: false, scopes }), 'only'), [7]),
    )
    expect(saved?.access).toEqual({
      kind: 'grants',
      items: [
        { kind: 'device', deviceId: 7 },
        { kind: 'only-granted-features' },
        { kind: 'feature', featureId: 'app:media', effect: 'grant' },
      ],
    })
  })

  it('keeps the limit when one permission is changed', () => {
    const draft = withFeatureChoice(
      draftFromUser({ isAdmin: false, scopes }),
      'app:media',
      'default',
    )
    expect(saveRequestOf(draft)?.access).toEqual({
      kind: 'grants',
      items: [{ kind: 'all-devices' }, { kind: 'only-granted-features' }],
    })
  })

  it('reads the limit, and a person without the item is not limited', () => {
    expect(draftFromUser({ isAdmin: false, scopes }).limited).toBe(true)
    expect(
      draftFromUser({
        isAdmin: false,
        scopes: [{ type: 'grants', items: [{ kind: 'all-devices' }] }],
      }).limited,
    ).toBe(false)
  })

  it('a Save as a person never says the limit is removed', () => {
    expect(saveRequestOf(draftFromUser({ isAdmin: false, scopes }))?.limitRemoved).toBeUndefined()
  })

  it('picking Administrator says the limit is removed, and only for a limited person', () => {
    expect(saveRequestOf(withRole(draftFromUser({ isAdmin: false, scopes }), 'admin'))).toEqual({
      isAdmin: true,
      access: { kind: 'admin' },
      limitRemoved: true,
    })
    const plain = draftFromUser({
      isAdmin: false,
      scopes: [{ type: 'grants', items: [{ kind: 'all-devices' }] }],
    })
    expect(saveRequestOf(withRole(plain, 'admin'))).toEqual({
      isAdmin: true,
      access: { kind: 'admin' },
    })
  })
})

describe('a limited person with no device at all', () => {
  const mediaOnly = [
    {
      type: 'grants' as const,
      items: [
        { kind: 'only-granted-features' as const },
        { kind: 'feature' as const, featureId: 'app:media', effect: 'grant' as const },
      ],
    },
  ]

  it('reads as "only these devices" with none picked, and is not unconfigured', () => {
    const d = draftFromUser({ isAdmin: false, scopes: mediaOnly })
    expect(d.mode).toBe('only')
    expect(d.pickedIds).toEqual([])
    expect(d.unconfigured).toBe(false)
  })

  it('can be saved, and the Save gives no device', () => {
    const d = draftFromUser({ isAdmin: false, scopes: mediaOnly })
    expect(invalidReasonOf(d)).toBeNull()
    expect(saveRequestOf(d)?.access).toEqual({ kind: 'grants', items: mediaOnly[0]?.items })
  })

  it('a person without the limit still needs a device in "only these devices"', () => {
    const d = withMode(
      draftFromUser({
        isAdmin: false,
        scopes: [{ type: 'grants', items: [{ kind: 'all-devices' }] }],
      }),
      'only',
    )
    expect(invalidReasonOf(d)).toBe('no-allowed-device')
  })
})

describe('an administrator whose row holds the limit', () => {
  const items = [
    { kind: 'only-granted-features' as const },
    { kind: 'device' as const, deviceId: 7 },
    { kind: 'feature' as const, featureId: 'app:media', effect: 'grant' as const },
  ]
  const stored = { isAdmin: true, scopes: [{ type: 'grants' as const, items }] }

  it('reads as limited, and demoting them saves the access with the limit in it', () => {
    const d = draftFromUser(stored)
    expect(d.role).toBe('admin')
    expect(d.limited).toBe(true)
    const request = saveRequestOf(withRole(d, 'viewer'))
    expect(request?.isAdmin).toBe(false)
    expect(request?.limitRemoved).toBeUndefined()
    expect(request?.access).toEqual({
      kind: 'grants',
      items: [items[1], items[0], items[2]],
    })
  })

  it('a Save that leaves them an administrator does not say the limit is removed', () => {
    expect(saveRequestOf(draftFromUser(stored))).toEqual({
      isAdmin: true,
      access: { kind: 'admin' },
    })
  })
})
