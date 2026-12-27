/**
 * A slow cluster costs the cluster's own items only (planning#1669): the device values of the same
 * request are read beside them, never after.
 *
 * Disarm: await the cluster items before the device ones and the bindings are never asked.
 */
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { readValues } from '../read-values.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

describe('readValues', () => {
  it('reads the devices while a cluster item is still on its way', async () => {
    let answer: (value: { status: 'failed'; reason: 'read-failed' }) => void = () => undefined
    const slow = new Promise<{ status: 'failed'; reason: 'read-failed' }>((resolve) => {
      answer = resolve
    })
    const asked: string[] = []
    const not = async (): Promise<never> => {
      throw new Error('not asked here')
    }
    const read = readValues(
      {
        deviceManager: {
          getLinkedDevices: not,
          setTileChoice: not,
          getBindings: not,
          getDeviceStatusAggregate: not,
          getDeviceStatusAggregateBatch: not,
          getRoleDisplayDefaults: not,
          getDevice: not,
          getWireableFields: not,
          getBindingsBatch: async () => {
            asked.push('bindings')
            return []
          },
        },
        mayView: () => true,
        logger,
        isAdmin: true,
        cluster: { nodeMetric: () => slow, pipelineMetric: () => slow },
        today: { read: not },
        caller: { userId: 'u', isAdmin: true },
      },
      [
        { source: 'node-metric', metric: 'cpu' },
        { deviceId: 1, cap: 'battery', path: 'level' },
      ],
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(asked).toEqual(['bindings'])
    answer({ status: 'failed', reason: 'read-failed' })
    expect((await read)[0]?.reason).toBe('read-failed')
  })
})
