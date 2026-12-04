/** A port is chosen free in the book AND on the host; a basePort edit moves an instance's cameras. */
import { createServer, type Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { makeInMemoryRecords } from '@dominevo/types'
import { EndpointBook } from '../endpoint-book.js'
import { OnvifEndpointsKind } from '../settings-schema.js'
import { freeBasePort } from './free-base-port.js'

const held: Server[] = []
afterEach(async () => {
  for (const server of held.splice(0))
    await new Promise<void>((resolve) => server.close(() => resolve()))
})

async function hold(port = 0): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, resolve)
  })
  held.push(server)
  const address = server.address()
  return typeof address === 'object' && address !== null ? address.port : 0
}

async function bookOf(): Promise<EndpointBook> {
  const world = makeInMemoryRecords('export-onvif')
  await world.records.declare({ endpoints: OnvifEndpointsKind })
  const book = new EndpointBook(world.records.kind(OnvifEndpointsKind))
  await book.load()
  return book
}

describe('endpoint ports', () => {
  it('skips a port the OS already holds', async () => {
    const taken = await hold(await freeBasePort())
    const book = await bookOf()
    const endpoint = await book.allocate({
      instanceId: 'a',
      deviceId: 1,
      name: 'Cam',
      basePort: taken,
    })
    expect(endpoint.port).not.toBe(taken)
    expect(endpoint.port).toBeGreaterThan(taken)
  })

  it('skips a port whose RTSP twin is held', async () => {
    const free = await freeBasePort()
    const twin = await hold(free + 1000).catch(() => 0)
    if (twin === 0) return
    const book = await bookOf()
    const endpoint = await book.allocate({
      instanceId: 'a',
      deviceId: 1,
      name: 'Cam',
      basePort: free,
    })
    expect(endpoint.port).not.toBe(free)
  })

  it('moves every camera of an instance to the new base port, keeping identity', async () => {
    const book = await bookOf()
    const first = await book.allocate({
      instanceId: 'a',
      deviceId: 1,
      name: 'One',
      basePort: 21000,
    })
    const second = await book.allocate({
      instanceId: 'a',
      deviceId: 2,
      name: 'Two',
      basePort: 21000,
    })
    await book.reassignPorts('a', 22000)
    const moved = [book.get('a', 1), book.get('a', 2)]
    expect(moved.map((e) => e !== undefined && e.port >= 22000)).toEqual([true, true])
    expect(moved[0]?.uuid).toBe(first.uuid)
    expect(moved[1]?.mac).toBe(second.mac)
  })
})
