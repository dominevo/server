/**
 * Unraid integrations are `connections` records (planning#416, D1007): the addon's runtime reads
 * the record, API key included, and the key never sits in the stored data.
 */
import { instancesOfCap, makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildUnraidInstances, unraidConnectionOf, unraidRecordKinds } from '../unraid-instances.js'

const ADDON = 'provider-unraid'
const MARK_HOST = 'tower-marked-by-the-spec.example'
const SECRET = 'unraid-api-key-the-spec-must-see-again'

async function world() {
  const mem = makeInMemoryRecords(ADDON)
  await mem.records.declare(unraidRecordKinds)
  await mem.records.kind(unraidRecordKinds.connections).put(
    {
      id: 'int_0001',
      data: {
        name: 'Tower',
        host: MARK_HOST,
        port: 8443,
        https: false,
        allowSelfSigned: true,
        apiKey: SECRET,
        pollIntervalMs: 20_000,
      },
    },
    { ifRev: 0 },
  )
  const instances = buildUnraidInstances(mem.records, {
    onChanged: async () => undefined,
    makeClient: () => {
      throw new Error('no client in this spec')
    },
  })
  return { mem, instances }
}

describe('unraid integration instances', () => {
  it('the runtime reads the connection from the record, API key included', async () => {
    const w = await world()
    const read = await unraidConnectionOf(w.instances, 'int_0001')
    expect(read?.apiKeyLocked).toBe(false)
    expect(read?.connection).toMatchObject({
      host: MARK_HOST,
      port: 8443,
      https: false,
      allowSelfSigned: true,
      apiKey: SECRET,
      pollIntervalMs: 20_000,
    })
    expect(JSON.stringify(w.mem.tables.get('connections')?.get('int_0001')?.data)).not.toContain(
      SECRET,
    )
  })

  it('reads no connection from a record without a host', async () => {
    const w = await world()
    await w.instances.createInstance({ id: 'int_0009', name: 'Empty' })
    expect(await unraidConnectionOf(w.instances, 'int_0009')).toBeNull()
    expect(await unraidConnectionOf(w.instances, 'int_0404')).toBeNull()
  })

  it('a server is a broker instance of kind unraid, and still a device integration', async () => {
    const w = await world()
    const provider = w.instances.toProvider()
    const source = {
      holders: async () => [ADDON],
      describe: () => provider.describe(),
      listInstances: () => provider.listInstances(),
    }
    const brokers = await instancesOfCap(source, 'broker', { kind: 'unraid' })
    expect(brokers.unreadable).toEqual([])
    expect(brokers.instances.map((b) => b.instance.id)).toEqual(['int_0001'])
    expect(brokers.instances[0]?.kind.functionCap).toBe('device-provider')
    expect((await instancesOfCap(source, 'broker', { kind: 'mqtt' })).instances).toEqual([])
  })
})
