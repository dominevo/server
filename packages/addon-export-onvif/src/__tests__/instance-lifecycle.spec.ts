/** A change to an export target applies to its cameras live. */
import { describe, expect, it } from 'vitest'
import type { OnvifInstanceRow } from '../device-export-provider.js'
import { InstanceLifecycle, type ResolvedInstance } from '../instance-lifecycle.js'
import type { OnvifEndpointBody } from '../settings-schema.js'
import { RecordingLogger } from './fakes.js'

function endpoint(deviceId: number, exposed = true): OnvifEndpointBody {
  return {
    name: `Cam ${deviceId}`,
    instanceId: 'a',
    deviceId,
    port: 8100 + deviceId,
    mac: 'm',
    uuid: 'u',
    serial: 's',
    exposed,
  }
}

function world(initial: ResolvedInstance | null) {
  const log: string[] = []
  let current = initial
  const lifecycle = new InstanceLifecycle({
    logger: new RecordingLogger(),
    read: async () => current,
    start: async (_i, e) => {
      log.push(`start:${e.deviceId}`)
    },
    stopInstance: async (id) => {
      log.push(`stop:${id}`)
    },
    endpoints: () => [endpoint(1), endpoint(2, false), endpoint(3)],
    reassignPorts: async (_id, port) => {
      log.push(`ports:${port}`)
    },
    clearIps: async () => {
      log.push('clear-ips')
    },
    dropInstance: async () => {
      log.push('drop')
    },
    pruneNames: async () => {
      log.push('prune')
    },
  })
  return {
    log,
    lifecycle,
    set: (next: ResolvedInstance | null) => {
      current = next
    },
  }
}

const row = (body: OnvifInstanceRow['body']): OnvifInstanceRow => ({ id: 'a', body })
const BODY = { name: 'NVR', username: 'nvr', password: 'secret', addressing: 'port' as const }

describe('instance lifecycle', () => {
  it('created starts the exposed cameras only', async () => {
    const w = world({ row: row(BODY), enabled: true })
    await w.lifecycle.apply('a', 'created')
    expect(w.log).toEqual(['stop:a', 'start:1', 'start:3'])
  })

  it('disabled stops the endpoints and starts nothing', async () => {
    const w = world({ row: row(BODY), enabled: false })
    await w.lifecycle.apply('a', 'updated')
    expect(w.log).toEqual(['stop:a'])
  })

  it('deleted stops, drops the book rows and the names', async () => {
    const w = world(null)
    await w.lifecycle.apply('a', 'deleted')
    expect(w.log).toEqual(['stop:a', 'drop', 'prune'])
  })

  it('a credential edit restarts the cameras; an unchanged save does not', async () => {
    const w = world({ row: row(BODY), enabled: true })
    await w.lifecycle.apply('a', 'created')
    w.log.length = 0
    await w.lifecycle.apply('a', 'updated')
    expect(w.log).toEqual([])
    w.set({ row: row({ ...BODY, password: 'other' }), enabled: true })
    await w.lifecycle.apply('a', 'updated')
    expect(w.log).toEqual(['stop:a', 'start:1', 'start:3'])
  })

  it('a first-port edit moves the cameras before they restart', async () => {
    const w = world({ row: row({ ...BODY, basePort: 8100 }), enabled: true })
    await w.lifecycle.apply('a', 'created')
    w.log.length = 0
    w.set({ row: row({ ...BODY, basePort: 9100 }), enabled: true })
    await w.lifecycle.apply('a', 'updated')
    expect(w.log).toEqual(['stop:a', 'ports:9100', 'start:1', 'start:3'])
  })

  it('a macvlan range edit forgets the addresses', async () => {
    const w = world({
      row: row({ ...BODY, addressing: 'macvlan', macvlanIpRangeStart: '192.0.2.50' }),
      enabled: true,
    })
    await w.lifecycle.apply('a', 'created')
    w.log.length = 0
    w.set({
      row: row({ ...BODY, addressing: 'macvlan', macvlanIpRangeStart: '192.0.2.80' }),
      enabled: true,
    })
    await w.lifecycle.apply('a', 'updated')
    expect(w.log[1]).toBe('clear-ips')
  })
})
