/**
 * `clientNetwork` is the hub's own reading of the request. A value the client
 * sent must never reach the broker: the diagnosis would believe a forged
 * position.
 */
import { describe, expect, it } from 'vitest'
import type { InferProvider, WebrtcClientNetwork } from '@dominevo/types'
import type { webrtcSessionCapability } from '@dominevo/types'
import { enrichInputWithClientNetwork } from '../trpc.router.js'

type HandleOfferInput = Parameters<InferProvider<typeof webrtcSessionCapability>['handleOffer']>[0]

const forged: WebrtcClientNetwork = { ip: '192.168.1.2', ipClass: 'lan', via: 'direct', host: null }
const real: WebrtcClientNetwork = {
  ip: '203.0.113.7',
  ipClass: 'remote',
  via: 'proxy',
  host: 'hub.example.com',
}
const CALLER = { userId: 'u-1', isAdmin: true } as const

const offer: HandleOfferInput = {
  caller: CALLER,
  deviceId: 5,
  sdpOffer: 'v=0',
  clientNetwork: forged,
}

describe('enrichInputWithClientNetwork', () => {
  it("the server's reading always wins over a client-sent value", () => {
    expect(enrichInputWithClientNetwork(offer, real).clientNetwork).toEqual(real)
  })

  it('drops a client-sent value when the server has no request to read', () => {
    const out = enrichInputWithClientNetwork(offer, null)
    expect(out.clientNetwork).toBeUndefined()
    expect(out.deviceId).toBe(5)
  })

  it('does not mutate the caller input', () => {
    enrichInputWithClientNetwork(offer, real)
    expect(offer.clientNetwork).toEqual(forged)
  })
})
