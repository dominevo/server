/**
 * Enpal integrations are `connections` records (planning#416, D1007): the addon's runtime reads
 * the record, API key included.
 */
import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { EnpalError } from '../enpal-client.js'
import { createSnapshot } from '../enpal-snapshot.js'
import { buildEnpalInstances, enpalConnectionOf, enpalRecordKinds } from '../enpal-instances.js'

const ADDON = 'provider-enpal'
const MARK_HOST = '192.0.2.77'
const SECRET = 'enpal-token-the-spec-must-see-again'

async function world() {
  const mem = makeInMemoryRecords(ADDON)
  await mem.records.declare(enpalRecordKinds)
  await mem.records.kind(enpalRecordKinds.connections).put(
    {
      id: 'int_0001',
      data: {
        name: 'Box',
        host: MARK_HOST,
        source: 'influx',
        influxPort: 8087,
        org: 'marked-org',
        bucket: 'marked_bucket',
        token: SECRET,
        pagePort: 8080,
        pollIntervalMs: 20_000,
        invertBatteryPower: true,
      },
    },
    { ifRev: 0 },
  )
  const instances = buildEnpalInstances(mem.records, {
    onChanged: async () => undefined,
  })
  return { mem, instances }
}

describe('enpal integration instances', () => {
  it('reads the marked field and the API key from the record', async () => {
    const w = await world()

    const read = await enpalConnectionOf(w.instances, 'int_0001')
    expect(read?.tokenLocked).toBe(false)
    expect(read?.connection).toMatchObject({
      host: MARK_HOST,
      source: 'influx',
      influxPort: 8087,
      org: 'marked-org',
      bucket: 'marked_bucket',
      token: SECRET,
      pagePort: 8080,
      pollIntervalMs: 20_000,
      invertBatteryPower: true,
    })
    expect(JSON.stringify(w.mem.tables.get('connections')?.get('int_0001')?.data)).not.toContain(
      SECRET,
    )
  })

  it('tests a connection from the host alone; the token stays optional', async () => {
    const mem = makeInMemoryRecords(ADDON)
    await mem.records.declare(enpalRecordKinds)
    const probed: string[] = []
    const instances = buildEnpalInstances(mem.records, {
      onChanged: async () => undefined,
      probe: async (connection) => {
        probed.push(connection.host)
        if (connection.token !== '') throw new Error('token must stay empty')
        return createSnapshot('device-page', [], 1)
      },
    })
    expect((await instances.describe()).canTest).toBe(true)

    const missing = await instances.testInstance({
      id: null,
      values: { token: 'secret' },
    })
    expect(missing).toMatchObject({ success: false, status: 'rejected' })
    expect(probed).toEqual([])

    const ok = await instances.testInstance({
      id: null,
      values: { host: '192.0.2.10' },
    })
    expect(ok).toMatchObject({ success: true, status: 'validated' })
    expect(probed).toEqual(['192.0.2.10'])

    const refused = buildEnpalInstances(mem.records, {
      onChanged: async () => undefined,
      probe: async () => {
        throw new EnpalError('unauthorized', 'influxdb', 'Enpal box refused the token')
      },
    })
    const rejected = await refused.testInstance({
      id: null,
      values: { host: '192.0.2.10', token: 'nope' },
    })
    expect(rejected).toMatchObject({ success: false, status: 'rejected' })
  })

  it('reads no connection from a record without a host', async () => {
    const w = await world()
    await w.instances.createInstance({ id: 'int_0009', name: 'Empty' })
    expect(await enpalConnectionOf(w.instances, 'int_0009')).toBeNull()
    expect(await enpalConnectionOf(w.instances, 'int_0404')).toBeNull()
  })
})
