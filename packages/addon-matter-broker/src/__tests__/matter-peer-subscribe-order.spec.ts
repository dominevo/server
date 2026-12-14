import { describe, expect, it } from 'vitest'
import { subscribableFromPeer } from '../matter-peer-subscribe.js'

/**
 * One subscription report can carry the LockState attribute AND the LockOperation event
 * of the same operation. The event holds who did it, so it is delivered first: whoever
 * reacts to the state change then finds the operation already on the slice (planning#1234).
 */
const DOOR_LOCK = 0x101

describe('a report that carries attributes and events', () => {
  it('delivers the events before the attributes', async () => {
    const held: { updated: ((update: unknown) => Promise<void>) | null } = {
      updated: null,
    }
    const peer = {
      lifecycle: { isOnline: true },
      stateOf: () => ({}),
      setStateOf: async () => undefined,
      interaction: {
        subscribe: async (request: { updated: (update: unknown) => Promise<void> }) => {
          held.updated = request.updated
          return { close: async () => undefined }
        },
      },
    }
    const order: string[] = []
    const subscribable = subscribableFromPeer(peer, '1')
    await subscribable?.subscribe({
      onReport: (report) => order.push(`attribute:${report.attributeId}`),
      onEvent: (event) => order.push(`event:${event.eventId}`),
    })
    expect(held.updated).not.toBeNull()
    await held.updated?.([
      [
        {
          kind: 'attr-value',
          path: { endpointId: 1, clusterId: DOOR_LOCK, attributeId: 0 },
          value: 1,
        },
        {
          kind: 'event-value',
          path: { endpointId: 1, clusterId: DOOR_LOCK, eventId: 2 },
          number: 7,
          epochTimestamp: 1_700_000_000_000,
          value: { lockOperationType: 1, operationSource: 3, userIndex: 2 },
        },
      ],
    ])
    expect(order).toEqual(['event:2', 'attribute:0'])
  })
})
