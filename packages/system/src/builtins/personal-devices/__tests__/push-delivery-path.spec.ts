/**
 * The `more` path of a trimmed push (planning#1401): the extension fetches it through the same
 * segment check as every hub path, so the id is spelled path-safe (a `+` from an event label, a
 * `/`, an over-long id) and the route reads it back, percent-encoded as the extension sends it.
 *
 * Disarm: spell the id raw in `deliveryPathOf` -> the path holds `+` and `/`; drop `idOfSegment`
 * in the route -> an alias or a spelled id answers unknown.
 */
import { CALLER_DEVICE_BINDING_HEADER, CALLER_USER_ID_HEADER } from '@dominevo/types'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createPushDeliveryHandler } from '../push/delivery-route.js'
import { PushDeliveryStore } from '../push/delivery-store.js'
import { deliveryPathOf } from '../push/push-payload.js'
import { spyLogger } from './push-test-support.js'

const NSE_SEGMENT = /^[A-Za-z0-9\-_.~:@]+$/
const IDS = [
  'rule-1:aud:592:lcrying+scream:1797731710417:grp-1',
  'r:a/b c%d?e#f:t',
  `${'r'.repeat(36)}:${'a|b+c/'.repeat(25)}@1443:1797731710417:${'g'.repeat(36)}`,
]

let server: Server | null = null
afterEach(() => {
  server?.close()
  server = null
})

async function get(store: PushDeliveryStore, path: string, user: string): Promise<number> {
  const handler = createPushDeliveryHandler({ store, logger: spyLogger() })
  server = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ok) => server?.listen(0, '127.0.0.1', ok))
  const { port } = server.address() as AddressInfo
  const headers = { [CALLER_USER_ID_HEADER]: user, [CALLER_DEVICE_BINDING_HEADER]: '9' }
  return new Promise((resolve, reject) => {
    const call = request({ host: '127.0.0.1', port, path, headers }, (res) => {
      res.resume()
      res.on('end', () => resolve(res.statusCode ?? 0))
    })
    call.on('error', reject)
    call.end()
  })
}

describe('push/delivery/<id> of an awkward delivery id', () => {
  it.each(IDS)('is 3 valid segments within 256 characters: %s', (id) => {
    const path = deliveryPathOf(id)
    const parts = path.split('/')
    expect(parts).toHaveLength(3)
    expect(path.length).toBeLessThanOrEqual(256)
    for (const part of parts) expect(part).toMatch(NSE_SEGMENT)
    expect(path).not.toContain('?')
  })

  it.each(IDS)('opens for its owner as the extension requests it: %s', async (id) => {
    const store = new PushDeliveryStore(() => 1_800_000_000_000)
    store.park({ deliveryId: id, deviceId: 9, ownerUserId: 'alice', sealed: 'SEALED' })
    // The extension percent-encodes each segment, `:` and `@` included.
    const request = `/${deliveryPathOf(id)
      .split('/')
      .slice(1)
      .map((s) => encodeURIComponent(s).replace(/[:@]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
      .join('/')}`
    expect(await get(store, request, 'alice')).toBe(200)
    expect(await get(store, request, 'bob')).toBe(404)
    // The app that still holds the raw id reaches the same row.
    expect(await get(store, `/delivery/${encodeURIComponent(id)}`, 'alice')).toBe(200)
  })
})
