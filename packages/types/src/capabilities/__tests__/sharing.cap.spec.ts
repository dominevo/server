import { describe, expect, it } from 'vitest'
import { ShareResourceSchema, sharingCapability } from '../sharing.cap.js'

describe('sharing cap', () => {
  it('names only device and notification-target as shareable', () => {
    expect(ShareResourceSchema.safeParse({ kind: 'device', id: '12' }).success).toBe(true)
    expect(ShareResourceSchema.safeParse({ kind: 'notification-target', id: 'x' }).success).toBe(
      true,
    )
    expect(ShareResourceSchema.safeParse({ kind: 'room', id: '1' }).success).toBe(false)
  })

  it('is a system singleton whose methods all identify the caller', () => {
    expect(sharingCapability.scope).toBe('system')
    expect(sharingCapability.mode).toBe('singleton')
    for (const m of Object.values(sharingCapability.methods)) {
      expect(m.caller).toBe('required')
      expect(m.auth).toBe('protected')
    }
  })
})
