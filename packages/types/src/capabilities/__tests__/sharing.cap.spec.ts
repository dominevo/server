import { describe, expect, it } from 'vitest'
import { ShareResourceSchema, sharingCapability } from '../sharing.cap.js'

describe('sharing cap', () => {
  it('names only device, notification-target and dashboard as shareable', () => {
    expect(ShareResourceSchema.safeParse({ kind: 'device', id: '12' }).success).toBe(true)
    expect(ShareResourceSchema.safeParse({ kind: 'notification-target', id: 'x' }).success).toBe(
      true,
    )
    expect(ShareResourceSchema.safeParse({ kind: 'dashboard', id: 'x' }).success).toBe(true)
    expect(ShareResourceSchema.safeParse({ kind: 'room', id: '1' }).success).toBe(false)
  })

  it('is a system singleton; user methods identify the caller, internal reads are admin-only', () => {
    expect(sharingCapability.scope).toBe('system')
    expect(sharingCapability.mode).toBe('singleton')
    const internal = ['grantsForResource', 'resourcesSharedWith']
    for (const [name, m] of Object.entries(sharingCapability.methods)) {
      if (internal.includes(name)) {
        expect(m.auth).toBe('admin')
        expect('caller' in m && m.caller).toBeFalsy()
      } else {
        expect(m.caller).toBe('required')
        expect(m.auth).toBe('protected')
      }
    }
  })
})
