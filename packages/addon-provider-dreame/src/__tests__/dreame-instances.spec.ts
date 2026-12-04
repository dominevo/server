import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildDreameInstances, dreameConnectionOf, dreameRecordKinds } from '../dreame-instances.js'

const PASSWORD = 'acct-pw-CANARY-91'
const INTEGRATION_ID = 'int_0001'

async function world() {
  const mem = makeInMemoryRecords('provider-dreame')
  await mem.records.declare(dreameRecordKinds)
  await mem.records.kind(dreameRecordKinds.connections).put(
    {
      id: INTEGRATION_ID,
      data: {
        name: 'Home account',
        username: 'marked@example.com',
        password: PASSWORD,
        region: 'us',
        pollIntervalMs: 45000,
      },
    },
    { ifRev: 0 },
  )
  return mem
}

describe('dreame instances', () => {
  it('the runtime reads the connection from the record, password included', async () => {
    const mem = await world()
    const instances = buildDreameInstances(mem.records, {
      onChanged: async () => undefined,
      tester: {
        testSettings: async () => ({ outcome: 'validated' }),
      },
    })
    expect(await dreameConnectionOf(instances, INTEGRATION_ID)).toEqual({
      username: 'marked@example.com',
      password: PASSWORD,
      region: 'us',
      pollIntervalMs: 45000,
    })
    expect(await dreameConnectionOf(instances, 'int_9999')).toBeNull()
    expect(JSON.stringify([...(mem.tables.get('connections')?.values() ?? [])])).not.toContain(
      PASSWORD,
    )
  })
})
