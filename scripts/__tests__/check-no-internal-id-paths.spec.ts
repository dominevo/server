import { describe, expect, it } from 'vitest'
import { findInternalIdPaths } from '../check-no-internal-id-paths.js'

function scan(content: string): number {
  return findInternalIdPaths([{ rel: 'packages/x/src/a.ts', content }]).length
}

describe('check-no-internal-id-paths', () => {
  it('refuses a deleted helper by name', () => {
    expect(scan('const s = deliveryPathSegment(id)')).toBe(1)
    expect(scan('const id = idOfSegment(seg)')).toBe(1)
    expect(scan('deliveryAlias(id)')).toBe(1)
  })

  it('refuses a delivery path that composes an internal id', () => {
    expect(scan('const p = `live/${cameraDeviceId}/${deliveryId}`')).toBe(1)
    expect(scan('const p = `controls/${record.deliveryId}`')).toBe(1)
    expect(scan('const p = `push/delivery/${deliveryId}`')).toBe(1)
    expect(scan('const p = `media/${deliveryId}/still`')).toBe(1)
    expect(scan('const p = `${LIVE_EXCHANGE_PREFIX}/${deliveryId}`')).toBe(1)
  })

  it('refuses a path builder handed an internal id', () => {
    expect(scan('return livePathOf(entry.id)')).toBe(1)
    expect(scan('return deliveryPathOf(notificationId)')).toBe(1)
  })

  it('accepts the reference, and prose that names the old helpers', () => {
    expect(scan('return `${LIVE_EXCHANGE_PREFIX}/${deliveryRef}`')).toBe(0)
    expect(scan('return livePathOf(ref)')).toBe(0)
    expect(scan(' * the old idOfSegment alias scan is deleted')).toBe(0)
    expect(scan('// deliveryPathSegment was removed')).toBe(0)
  })
})
