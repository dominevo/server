/** Deleting a device releases its endpoints; unexposing it does not. */
import { describe, expect, it } from 'vitest'
import { makeInMemoryRecords } from '@dominevo/types'
import { createOnvifRemovalHook } from '../device-removal-hook.js'
import { EndpointBook } from '../endpoint-book.js'
import { OnvifEndpointsKind } from '../settings-schema.js'
import { RecordingLogger } from './fakes.js'

async function world() {
  const records = makeInMemoryRecords('export-onvif')
  await records.records.declare({ endpoints: OnvifEndpointsKind })
  const book = new EndpointBook(records.records.kind(OnvifEndpointsKind))
  await book.load()
  await book.allocate({ instanceId: 'a', deviceId: 11, name: 'Garage' })
  await book.allocate({ instanceId: 'b', deviceId: 11, name: 'Garage' })
  await book.allocate({ instanceId: 'a', deviceId: 12, name: 'Yard' })
  const stopped: string[] = []
  const hook = createOnvifRemovalHook({
    logger: new RecordingLogger(),
    book,
    stop: async (instanceId, deviceId) => {
      stopped.push(`${instanceId}:${deviceId}`)
    },
  })
  return { book, hook, stopped }
}

describe('onvif device-removal-hook', () => {
  it('stops and releases every endpoint of the removed device only', async () => {
    const { book, hook, stopped } = await world()
    const result = await hook.onDeviceRemoved({
      deviceId: 11,
      deletedAt: 0,
      providerAddonId: 'export-onvif',
    })
    expect(result.counts).toEqual({ 'onvif-endpoints': 2 })
    expect(stopped.sort()).toEqual(['a:11', 'b:11'])
    expect(book.get('a', 11)).toBeUndefined()
    expect(book.get('a', 12)).toBeDefined()
  })

  it('lists what it holds per device', async () => {
    const { hook } = await world()
    const entries = await hook.listDeviceData()
    expect(entries.filter((e) => e.deviceId === 11)).toHaveLength(2)
  })

  it('describeDeviceUse names the endpoints of the device only', async () => {
    const { hook } = await world()
    const use = await hook.describeDeviceUse?.({ deviceId: 11 })
    expect(use?.read).toBe('ok')
    expect(use?.references.map((r) => [r.kind, r.refId, r.effect]).sort()).toEqual([
      ['export', 'a:11', 'deleted-with-device'],
      ['export', 'b:11', 'deleted-with-device'],
    ])
    expect((await hook.describeDeviceUse?.({ deviceId: 99 }))?.references).toEqual([])
  })

  it('describeDeviceUse is failed, not empty, when the book cannot be read', async () => {
    const { book } = await world()
    const hook = createOnvifRemovalHook({
      logger: new RecordingLogger(),
      book: Object.assign(Object.create(book), {
        listAll: () => {
          throw new Error('book unreadable')
        },
      }),
      stop: async () => {},
    })
    expect(await hook.describeDeviceUse?.({ deviceId: 11 })).toEqual({
      read: 'failed',
      error: 'book unreadable',
      references: [],
    })
  })
})
