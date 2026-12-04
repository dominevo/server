/**
 * Tuya integrations are `connections` records (planning#416, D1007): the addon's runtime reads
 * the record, Access Secret included.
 */
import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { TuyaCloudError } from '@apocaliss92/nodetuya'
import { REDACTED_SECRET } from '@dominevo/types'
import { vi } from 'vitest'
import { buildTuyaConnectionTestProvider } from '../tuya-connection-test.js'
import type { TuyaCloudFactory } from '../tuya-integration-manager.js'
import { buildTuyaInstances, tuyaConnectionOf, tuyaRecordKinds } from '../tuya-instances.js'

const ADDON = 'provider-tuya'
const MARK_ID = 'access-id-marked-by-the-spec'
const SECRET = 'tuya-secret-the-spec-must-see-again'

async function world() {
  const mem = makeInMemoryRecords(ADDON)
  await mem.records.declare(tuyaRecordKinds)
  await mem.records.kind(tuyaRecordKinds.connections).put(
    {
      id: 'int_0001',
      data: {
        name: 'Home',
        accessId: MARK_ID,
        accessSecret: SECRET,
        region: 'us',
        discoveryTimeoutMs: 9000,
      },
    },
    { ifRev: 0 },
  )
  // A Tuya cloud that accepts exactly one secret; records every project it was asked to read.
  const seen: Array<{ accessId: string; accessSecret: string }> = []
  const makeCloud: TuyaCloudFactory = (config) => {
    seen.push({ accessId: config.accessId, accessSecret: config.accessSecret })
    return {
      getDevices: async () => {
        if (config.accessSecret !== SECRET) throw new TuyaCloudError('sign invalid')
        return []
      },
    } as unknown as ReturnType<TuyaCloudFactory>
  }
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }
  const tester = buildTuyaConnectionTestProvider({
    makeCloud,
    logger: logger as never,
  })
  const instances = buildTuyaInstances(mem.records, {
    onChanged: async () => undefined,
    tester,
  })
  return { mem, instances, seen }
}

describe('tuya integration instances', () => {
  it('reads the marked field and the Access Secret from the record', async () => {
    const w = await world()

    expect(await tuyaConnectionOf(w.instances, 'int_0001')).toMatchObject({
      accessId: MARK_ID,
      accessSecret: SECRET,
      region: 'us',
      discoveryTimeoutMs: 9000,
    })
    expect(JSON.stringify(w.mem.tables.get('connections')?.get('int_0001')?.data)).not.toContain(
      SECRET,
    )
  })

  it('reads no connection from a record without credentials', async () => {
    const w = await world()
    await w.instances.createInstance({ id: 'int_0009', name: 'Empty' })
    expect(await tuyaConnectionOf(w.instances, 'int_0009')).toBeNull()
    expect(await tuyaConnectionOf(w.instances, 'int_0404')).toBeNull()
  })
})

describe('tuya testInstance', () => {
  it('offers the Test action', async () => {
    const w = await world()
    expect((await w.instances.describe()).canTest).toBe(true)
  })

  it('a stored instance is tested with its keychain secret when the form does not retype it', async () => {
    const w = await world()
    const result = await w.instances.testInstance({
      id: 'int_0001',
      values: {
        accessId: MARK_ID,
        accessSecret: REDACTED_SECRET,
        region: 'us',
      },
    })
    expect(result).toMatchObject({ success: true, status: 'validated' })
    expect(w.seen.at(-1)?.accessSecret).toBe(SECRET)
  })

  it('a draft with a wrong secret is rejected', async () => {
    const w = await world()
    const result = await w.instances.testInstance({
      id: null,
      values: { accessId: 'x', accessSecret: 'wrong', region: 'eu' },
    })
    expect(result).toMatchObject({ success: false, status: 'rejected' })
    expect(w.seen.at(-1)).toEqual({ accessId: 'x', accessSecret: 'wrong' })
  })
})
