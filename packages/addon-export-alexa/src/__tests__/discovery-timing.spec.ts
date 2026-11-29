import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { handleDiscovery } from '../handlers/discovery.js'
import type { AlexaEndpoint } from '../endpoints/types.js'

describe('Discover timing log', () => {
  it('reports durationMs and the slowest device on the returned-endpoints line', async () => {
    const info = vi.fn()
    const noop = (): void => undefined
    const l = { debug: noop, info, warn: noop, error: noop, withTags: () => l }
    const logger = l as unknown as IScopedLogger
    const costs = new Map([
      [1, 5],
      [2, 80],
      [3, 20],
    ])
    const endpoint = (id: number): AlexaEndpoint => ({ endpointId: `e${id}` }) as AlexaEndpoint
    await handleDiscovery(
      { namespace: 'Alexa.Discovery', name: 'Discover', messageId: 'm', payloadVersion: '3' },
      { scope: { type: 'BearerToken', token: 't' } },
      {
        ctx: {} as never,
        logger,
        listExposed: async () => [1, 2, 3].map((deviceId) => ({ deviceId }) as never),
        buildEndpoints: async (id) => {
          await new Promise((r) => setTimeout(r, costs.get(id) ?? 0))
          return [endpoint(id)]
        },
      },
      { userId: 'u' } as never,
      { deviceVisible: async () => true, filterEndpoints: async (e) => e },
    )
    const call = info.mock.calls.find((c) => c[0] === 'alexa discovery returned endpoints')
    expect(call?.[1].meta.slowestDeviceId).toBe(2)
    expect(call?.[1].meta.slowestDeviceMs).toBeGreaterThanOrEqual(70)
    expect(typeof call?.[1].meta.durationMs).toBe('number')
    expect(call?.[1].meta.count).toBe(3)
  })
})
