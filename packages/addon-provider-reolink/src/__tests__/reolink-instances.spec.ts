/**
 * Reolink integrations as typed records (planning#416, D1007): the runtime reads the record.
 */
import type { RecordIntegrationInstances } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type ReolinkConnectionBody, readHubConnections } from '../reolink-instances.js'

describe('reolink runtime reads the record', () => {
  const bodies: Record<string, ReolinkConnectionBody> = {
    int_0012: { name: 'Reolink' },
    int_0031: {
      name: 'Former hub',
      host: '10.0.31.1',
      username: 'user-31',
      password: 'secret-of-0031',
    },
  }
  function instancesOver(
    secrets: 'resolved' | 'unavailable',
  ): Pick<RecordIntegrationInstances<ReolinkConnectionBody>, 'readResolved'> {
    return {
      readResolved: async (id) => {
        const body = bodies[id]
        if (body === undefined) return null
        const open = secrets === 'unavailable' ? { ...body, password: undefined } : body
        return { id, body: open, enabled: true, secrets }
      },
    }
  }
  const integrations = [
    { id: 'int_0012', name: 'Reolink' },
    { id: 'int_0031', name: 'Former hub' },
    { id: 'int_0404', name: 'No record' },
  ]

  it('gives each integration the hub its own record names', async () => {
    const read = await readHubConnections(instancesOver('resolved'), integrations)
    expect(read.map((r) => [r.id, r.read.kind])).toEqual([
      ['int_0012', 'no-host'],
      ['int_0031', 'ok'],
      ['int_0404', 'no-host'],
    ])
    const hub = read[1]?.read
    expect(hub?.kind === 'ok' ? hub.connection.host : null).toBe('10.0.31.1')
    expect(hub?.kind === 'ok' ? hub.connection.password : null).toBe('secret-of-0031')
  })

  it('reads a record whose secrets the keychain could not serve as a locked password, never an empty one', async () => {
    const read = await readHubConnections(instancesOver('unavailable'), integrations)
    expect(read[1]?.read.kind).toBe('password-locked')
  })
})
