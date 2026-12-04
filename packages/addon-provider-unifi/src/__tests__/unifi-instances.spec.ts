/**
 * Unifi integrations are `connections` records (planning#416, D1007): the addon's runtime reads the
 * record, API key and password included, and the secrets never sit in the stored data.
 */
import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildUnifiInstances, unifiConnectionOf, unifiRecordKinds } from '../unifi-instances.js'

const ADDON = 'provider-unifi'
const MARK_HOST = 'controller-marked-by-the-spec.example'
const PASSWORD = 'unifi-password-the-spec-must-see-again'
const SECRET = 'unifi-api-key-the-spec-must-see-again'

async function world() {
  const mem = makeInMemoryRecords(ADDON)
  await mem.records.declare(unifiRecordKinds)
  await mem.records.kind(unifiRecordKinds.connections).put(
    {
      id: 'int_0001',
      data: {
        name: 'Controller',
        host: MARK_HOST,
        port: 8443,
        apiKey: SECRET,
        username: 'admin',
        password: PASSWORD,
        site: 'marked-site',
        allowSelfSigned: true,
        pollIntervalMs: 20_000,
      },
    },
    { ifRev: 0 },
  )
  const instances = buildUnifiInstances(mem.records, {
    onChanged: async () => undefined,
    makeClient: () => {
      throw new Error('no client in this spec')
    },
    statusOf: () => null,
  })
  return { mem, instances }
}

describe('unifi integration instances', () => {
  it('the runtime reads the connection from the record, API key and password included', async () => {
    const w = await world()
    const read = await unifiConnectionOf(w.instances, 'int_0001')
    expect(read?.credentialsLocked).toBe(false)
    expect(read?.connection).toMatchObject({
      host: MARK_HOST,
      port: 8443,
      apiKey: SECRET,
      username: 'admin',
      password: PASSWORD,
      site: 'marked-site',
      allowSelfSigned: true,
      pollIntervalMs: 20_000,
    })
    const stored = JSON.stringify(w.mem.tables.get('connections')?.get('int_0001')?.data)
    expect(stored).not.toContain(SECRET)
    expect(stored).not.toContain(PASSWORD)
  })

  it('reads no connection from a record without a host', async () => {
    const w = await world()
    await w.instances.createInstance({ id: 'int_0009', name: 'Empty' })
    expect(await unifiConnectionOf(w.instances, 'int_0009')).toBeNull()
    expect(await unifiConnectionOf(w.instances, 'int_0404')).toBeNull()
  })
})
