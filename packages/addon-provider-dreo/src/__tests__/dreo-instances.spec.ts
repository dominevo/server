/**
 * Dreo integrations are `connections` records (planning#416, D1007): the addon's runtime reads the
 * record, API key included.
 */
import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildDreoInstances, dreoConnectionOf, dreoRecordKinds } from '../dreo-instances.js'

const ADDON = 'provider-dreo'
const MARK_EMAIL = 'marked@spec.example'
const SECRET = 'dreo-password-the-spec-must-see-again'

async function world() {
  const mem = makeInMemoryRecords(ADDON)
  await mem.records.declare(dreoRecordKinds)
  await mem.records.kind(dreoRecordKinds.connections).put(
    {
      id: 'int_0001',
      data: {
        name: 'Account',
        email: MARK_EMAIL,
        password: SECRET,
        region: 'eu',
      },
    },
    { ifRev: 0 },
  )
  const instances = buildDreoInstances(mem.records, {
    onChanged: async () => undefined,
    tester: { testSettings: async () => ({ outcome: 'validated' }) },
  })
  return { mem, instances }
}

describe('dreo integration instances', () => {
  it('reads the connection from the record, keeping the API key out of the stored body', async () => {
    const w = await world()

    const read = await dreoConnectionOf(w.instances, 'int_0001')

    expect(read).toEqual({ email: MARK_EMAIL, password: SECRET, region: 'eu' })
    expect(JSON.stringify(w.mem.tables.get('connections')?.get('int_0001')?.data)).not.toContain(
      SECRET,
    )
  })

  it('reads no connection from a record without credentials', async () => {
    const w = await world()
    await w.instances.createInstance({ id: 'int_0009', name: 'Empty' })
    expect(await dreoConnectionOf(w.instances, 'int_0009')).toBeNull()
    expect(await dreoConnectionOf(w.instances, 'int_0404')).toBeNull()
  })
})
