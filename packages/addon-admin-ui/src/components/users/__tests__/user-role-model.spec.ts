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
  withApp,
  withMode,
  withPickedIds,
  withRole,
} from '../user-role-model'

describe('draftFromUser', () => {
  it('reads an admin as Admin', () => {
    const d = draftFromUser({ isAdmin: true, scopes: [] })
    expect(d.role).toBe('admin')
    expect(d.unconfigured).toBe(false)
  })

  it('reads all-devices plus an app item', () => {
    const d = draftFromUser({
      isAdmin: false,
      scopes: [
        {
          type: 'grants',
          items: [{ kind: 'all-devices' }, { kind: 'app', addonId: 'media-library' }],
        },
      ],
    })
    expect(d.mode).toBe('all')
    expect(d.apps).toEqual(['media-library'])
    expect(saveRequestOf(d)?.access).toEqual({
      kind: 'grants',
      items: [{ kind: 'all-devices' }, { kind: 'app', addonId: 'media-library' }],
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

describe('apps', () => {
  it('grants and withdraws one app at a time, never duplicating', () => {
    const start = draftFromUser({ isAdmin: false, scopes: [] })
    const on = withApp(withApp(start, 'pipeline-analytics', true), 'pipeline-analytics', true)
    expect(on.apps).toEqual(['pipeline-analytics'])
    const two = withApp(on, 'media-library', true)
    expect(withApp(two, 'pipeline-analytics', false).apps).toEqual(['media-library'])
  })
})
