/**
 * Whose access a stored picture asks for (D1274). The hub refuses a picture that names no camera
 * to everybody but an administrator, so `null` is the safe answer and must be the rare one.
 */
import { describe, expect, it } from 'vitest'
import { MediaStore, mediaRowCamera, OWNER_KINDS } from '../store/media-store.js'
import { buildMediaStoreForTest } from './media-store-test-helpers.js'

async function put(store: MediaStore, ownerKind: (typeof OWNER_KINDS)[number], deviceId: number) {
  return store.put({
    deviceId,
    ownerKind,
    ownerId: '1',
    kind: 'fullFrame',
    timestamp: 1,
    data: Buffer.from('x'),
  })
}

describe('the camera of a stored picture', () => {
  it('is the row’s own, for every owner kind but the mosaic of several cameras', () => {
    for (const ownerKind of OWNER_KINDS) {
      expect([ownerKind, mediaRowCamera({ ownerKind, deviceId: 7 })]).toEqual([
        ownerKind,
        ownerKind === 'mosaic' ? null : 7,
      ])
    }
  })

  it('is 0 for a photograph a person was enrolled with, and for nothing else', () => {
    expect(mediaRowCamera({ ownerKind: 'identity', deviceId: 0 })).toBe(0)
    expect(mediaRowCamera({ ownerKind: 'track', deviceId: 0 })).toBeNull()
  })

  it('is unknown for a row whose camera is unreadable', () => {
    for (const deviceId of [undefined, 'x', -1, 1.5]) {
      expect(mediaRowCamera({ ownerKind: 'track', deviceId })).toBeNull()
    }
  })

  it('travels with the bytes, and is read from the index alone', async () => {
    const { store } = await buildMediaStoreForTest()
    const face = await put(store, 'face', 7)
    const mosaic = await put(store, 'mosaic', 7)
    expect((await store.getBytesById(face))?.camera).toBe(7)
    expect((await store.getBytesById(mosaic))?.camera).toBeNull()
    expect(await store.cameraOf(face)).toBe(7)
    expect(await store.cameraOf(mosaic)).toBeNull()
    expect(await store.cameraOf(987_654)).toBeNull()
  })
})
