/**
 * Velux integrations are `connections` records (planning#416, D1007): the addon's runtime reads the
 * record, password included, and the password never sits in the stored data.
 */
import { makeInMemoryRecords, REDACTED_SECRET } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { VeluxLoginRefusedError } from '../velux-client-contract.js'
import { buildVeluxConnectionTestProvider } from '../velux-connection-test.js'
import { buildVeluxInstances, veluxConnectionOf, veluxRecordKinds } from '../velux-instances.js'

const ADDON = 'provider-velux'
const MARK_HOST = '192.0.2.65'
const SECRET = 'velux-password-the-spec-must-see-again'

async function world() {
  const mem = makeInMemoryRecords(ADDON)
  await mem.records.declare(veluxRecordKinds)
  await mem.records
    .kind(veluxRecordKinds.connections)
    .put(
      { id: 'int_0001', data: { name: 'Gateway', host: MARK_HOST, password: SECRET } },
      { ifRev: 0 },
    )
  // A gateway that accepts exactly one password; records every login it was asked for.
  const seen: Array<{ host: string; password: string }> = []
  const probe = async (input: { host: string; password: string }) => {
    seen.push(input)
    if (input.password !== SECRET) throw new VeluxLoginRefusedError()
    return { firmware: '2.0.0.71' }
  }
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  const tester = buildVeluxConnectionTestProvider({ logger: logger as never, probe })
  const instances = buildVeluxInstances(mem.records, { onChanged: async () => undefined, tester })
  return { mem, instances, seen }
}

describe('velux integration instances', () => {
  it('the runtime reads the connection from the record, password included', async () => {
    const w = await world()
    const read = await veluxConnectionOf(w.instances, 'int_0001')
    expect(read).toEqual({ host: MARK_HOST, password: SECRET })
    expect(JSON.stringify(w.mem.tables.get('connections')?.get('int_0001')?.data)).not.toContain(
      SECRET,
    )
  })

  it('reads no connection from a record without a host', async () => {
    const w = await world()
    await w.instances.createInstance({ id: 'int_0009', name: 'Empty' })
    expect(await veluxConnectionOf(w.instances, 'int_0009')).toBeNull()
    expect(await veluxConnectionOf(w.instances, 'int_0404')).toBeNull()
  })
})

describe('velux testInstance', () => {
  it('offers the Test action', async () => {
    const w = await world()
    expect((await w.instances.describe()).canTest).toBe(true)
  })

  it('a stored instance is tested with its keychain password when the form does not retype it', async () => {
    const w = await world()
    const result = await w.instances.testInstance({
      id: 'int_0001',
      values: { host: MARK_HOST, password: REDACTED_SECRET },
    })
    expect(result).toMatchObject({ success: true, status: 'validated' })
    expect(w.seen.at(-1)).toEqual({ host: MARK_HOST, password: SECRET })
  })

  it('a draft with a wrong password is rejected', async () => {
    const w = await world()
    const result = await w.instances.testInstance({
      id: null,
      values: { host: MARK_HOST, password: 'wrong' },
    })
    expect(result).toMatchObject({ success: false, status: 'rejected' })
    expect(w.seen.at(-1)).toEqual({ host: MARK_HOST, password: 'wrong' })
  })
})
