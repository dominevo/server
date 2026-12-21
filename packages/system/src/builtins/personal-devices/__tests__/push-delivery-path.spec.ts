/**
 * The `more` path of a trimmed push (planning#1404): the extension fetches `push/delivery/<dlv>`,
 * where `<dlv>` is the opaque delivery reference and nothing else — three valid segments inside
 * the extension's 256-character budget, whatever the internal delivery id looked like.
 *
 * Disarm: drop the shape gate in the route -> the old spelled form is served.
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
const REF = 'dlv_Aa0Bb1Cc2Dd3Ee4Ff5Gg6H'
const AWKWARD_IDS = [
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

describe('push/delivery/<dlv>', () => {
  it('is 3 valid segments within 256 characters, the reference alone', () => {
    const path = deliveryPathOf(REF)
    expect(path).toBe(`push/delivery/${REF}`)
    expect(path.length).toBeLessThanOrEqual(256)
    for (const part of path.split('/')) expect(part).toMatch(NSE_SEGMENT)
  })

  it('opens for its owner as the extension requests it, and for nobody else', async () => {
    const store = new PushDeliveryStore(() => 1_800_000_000_000)
    store.park({ deliveryRef: REF, deviceId: 9, ownerUserId: 'alice', sealed: 'SEALED' })
    const requested = `/${deliveryPathOf(REF).split('/').slice(1).join('/')}`
    expect(await get(store, requested, 'alice')).toBe(200)
    expect(await get(store, requested, 'bob')).toBe(404)
  })

  it.each(AWKWARD_IDS)('the old spelled form of %s is refused, never translated', async (id) => {
    const store = new PushDeliveryStore(() => 1_800_000_000_000)
    store.park({ deliveryRef: id, deviceId: 9, ownerUserId: 'alice', sealed: 'SEALED' })
    expect(await get(store, `/delivery/${encodeURIComponent(id)}`, 'alice')).toBe(404)
  })
})
