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

  it('re-points an endpoint onto another device keeping its identity; a held target is merged', async () => {
    const { book, hook, stopped } = await world()
    const before = book.get('a', 11)
    const dry = await hook.repointDeviceReferences({
      fromDeviceId: 11,
      toDeviceId: 21,
      dryRun: true,
    })
    expect(dry.references.map((r) => r.outcome)).toEqual(['would-repoint', 'would-repoint'])
    expect(dry.references.map((r) => r.keepsIdentity)).toEqual([true, true])
    expect(book.get('a', 11)).toBeDefined()

    await book.allocate({ instanceId: 'b', deviceId: 21, name: 'Porch' })
    const real = await hook.repointDeviceReferences({
      fromDeviceId: 11,
      toDeviceId: 21,
      dryRun: false,
    })
    expect(real.references.map((r) => [r.refId, r.outcome]).sort()).toEqual([
      ['a:11', 'repointed'],
      ['b:11', 'merged'],
    ])
    expect(real.references.find((r) => r.refId === 'a:11')?.keepsIdentity).toBe(true)
    expect(stopped.sort()).toEqual(['a:11', 'b:11'])
    const moved = book.get('a', 21)
    expect(moved?.port).toBe(before?.port)
    expect(moved?.uuid).toBe(before?.uuid)
    expect(moved?.mac).toBe(before?.mac)
    expect(book.get('a', 11)).toBeUndefined()
    expect(book.get('b', 11)).toBeUndefined()
    expect(book.get('b', 21)?.name).toBe('Porch')
  })

  it('serves the moved endpoint on the target the way an expose does, and not a merged one', async () => {
    const { book } = await world()
    await book.allocate({ instanceId: 'b', deviceId: 21, name: 'Porch' })
    const served: string[] = []
    const hook = createOnvifRemovalHook({
      logger: new RecordingLogger(),
      book,
      stop: async () => {},
      serve: async (instanceId, endpoint) => {
        served.push(`${instanceId}:${endpoint.deviceId}`)
      },
    })
    await hook.repointDeviceReferences({ fromDeviceId: 11, toDeviceId: 21, dryRun: false })
    expect(served).toEqual(['a:21'])
  })

  it('a move that throws midway reports the moved rows as moved and the rest as cannot-repoint', async () => {
    const records = makeInMemoryRecords('export-onvif')
    await records.records.declare({ endpoints: OnvifEndpointsKind })
    const real = records.records.kind(OnvifEndpointsKind)
    let puts = 0
    let armed = false
    const flaky = Object.create(real, {
      put: {
        value: async (...args: Parameters<typeof real.put>) => {
          if (armed && (puts += 1) === 2) throw new Error('disk full')
          return real.put(...args)
        },
      },
    })
    const book = new EndpointBook(flaky)
    await book.load()
    await book.allocate({ instanceId: 'a', deviceId: 11, name: 'Garage' })
    await book.allocate({ instanceId: 'b', deviceId: 11, name: 'Garage' })
    armed = true
    const served: string[] = []
    const hook = createOnvifRemovalHook({
      logger: new RecordingLogger(),
      book,
      stop: async () => {},
      serve: async (instanceId, endpoint) => {
        served.push(`${instanceId}:${endpoint.deviceId}`)
      },
    })
    const out = await hook.repointDeviceReferences({
      fromDeviceId: 11,
      toDeviceId: 21,
      dryRun: false,
    })
    expect(out.references.map((r) => [r.refId, r.outcome])).toEqual([
      ['a:11', 'repointed'],
      ['b:11', 'cannot-repoint'],
    ])
    expect(out.references[1]?.detail).toContain('disk full')
    expect(book.get('a', 21)).toBeDefined()
    expect(book.get('b', 11)).toBeDefined()
    expect(served.sort()).toEqual(['a:21', 'b:11'])
  })

  it('a selection moves only the endpoints it names; the others keep serving', async () => {
    const { book, hook, stopped } = await world()
    const out = await hook.repointDeviceReferences({
      fromDeviceId: 11,
      toDeviceId: 21,
      dryRun: false,
      only: { refs: [{ owner: 'export-onvif', kind: 'export', refId: 'a:9' }], recordedFor: 9 },
    })
    expect(out.references.map((r) => [r.refId, r.outcome])).toEqual([['a:11', 'repointed']])
    expect(out.selected).toBe(true)
    expect(stopped).toEqual(['a:11'])
    expect(book.get('a', 21)).toBeDefined()
    expect(book.get('b', 11)).toBeDefined()
    expect(book.get('b', 21)).toBeUndefined()
  })
})
