import { describe, expect, it, vi } from 'vitest'
import { createCapCallExecutor, routerKeyOf } from '../execute'

describe('routerKeyOf', () => {
  it('turns a kebab-case capability into its router key', () => {
    expect(routerKeyOf('device-manager')).toBe('deviceManager')
    expect(routerKeyOf('addon-settings')).toBe('addonSettings')
    expect(routerKeyOf('settings')).toBe('settings')
  })
})

describe('createCapCallExecutor', () => {
  it('calls the named mutation with the descriptor input, in order', async () => {
    const order: string[] = []
    const client = {
      deviceManager: {
        updateDeviceFieldsBatch: { mutate: vi.fn(async () => order.push('a')) },
      },
      addonSettings: { updateScopedSettings: { mutate: vi.fn(async () => order.push('b')) } },
    }
    const results = await createCapCallExecutor(client)([
      { cap: 'device-manager', method: 'updateDeviceFieldsBatch', input: { id: 1 } },
      { cap: 'addon-settings', method: 'updateScopedSettings', input: { id: 2 } },
    ])
    expect(order).toEqual(['a', 'b'])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    expect(client.deviceManager.updateDeviceFieldsBatch.mutate).toHaveBeenCalledWith({ id: 1 })
  })

  it('reports a missing procedure and a thrown mutation as rejected, without rejecting the batch', async () => {
    const boom = new Error('boom')
    const client = {
      deviceManager: {
        failing: {
          mutate: async () => {
            throw boom
          },
        },
      },
    }
    const results = await createCapCallExecutor(client)([
      { cap: 'device-manager', method: 'failing', input: {} },
      { cap: 'device-manager', method: 'absent', input: {} },
      { cap: 'nope', method: 'x', input: {} },
    ])
    expect(results[0]).toMatchObject({ status: 'rejected', reason: boom })
    expect(results[1]?.status).toBe('rejected')
    expect(results[2]?.status).toBe('rejected')
  })

  it('works through a callable proxy, as a tRPC client is', async () => {
    const mutate = vi.fn(async () => 'ok')
    const proxy = (): unknown =>
      new Proxy(() => undefined, {
        get: (_t, key) => (key === 'mutate' ? mutate : proxy()),
      })
    const results = await createCapCallExecutor(proxy())([
      { cap: 'device-manager', method: 'anything', input: { x: 1 } },
    ])
    expect(results[0]).toMatchObject({ status: 'fulfilled', value: 'ok' })
    expect(mutate).toHaveBeenCalledWith({ x: 1 })
  })
})
