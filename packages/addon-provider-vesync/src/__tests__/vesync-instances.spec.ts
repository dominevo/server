/**
 * VeSync accounts are `connections` records (planning#416, D1007): the runtime reads the record,
 * password included, and the password never sits in the stored data.
 */
import { DeviceType, makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildVeSyncCandidates } from '../vesync-discovery.js'
import { buildVeSyncInstances, vesyncConnectionOf, vesyncRecordKinds } from '../vesync-instances.js'

const ADDON = 'provider-vesync'
const SECRET = 'vesync-password-the-spec-must-see-again'

async function world() {
  const mem = makeInMemoryRecords(ADDON)
  await mem.records.declare(vesyncRecordKinds)
  await mem.records.kind(vesyncRecordKinds.connections).put(
    {
      id: 'int_0001',
      data: {
        name: 'Home',
        email: 'me@example.com',
        password: SECRET,
        region: 'EU',
        pollIntervalMs: 15_000,
      },
    },
    { ifRev: 0 },
  )
  const instances = buildVeSyncInstances(mem.records, { onChanged: async () => undefined })
  return { mem, instances }
}

describe('vesync integration instances', () => {
  it('the runtime reads the account from the record, password included', async () => {
    const w = await world()
    const read = await vesyncConnectionOf(w.instances, 'int_0001')
    expect(read?.passwordLocked).toBe(false)
    expect(read?.connection).toMatchObject({
      email: 'me@example.com',
      password: SECRET,
      region: 'EU',
      pollIntervalMs: 15_000,
    })
    expect(JSON.stringify(w.mem.tables.get('connections')?.get('int_0001')?.data)).not.toContain(
      SECRET,
    )
  })

  it('reads no account from a record without an email', async () => {
    const w = await world()
    await w.instances.createInstance({ id: 'int_0009', name: 'Empty' })
    expect(await vesyncConnectionOf(w.instances, 'int_0009')).toBeNull()
    expect(await vesyncConnectionOf(w.instances, 'int_0404')).toBeNull()
  })
})

describe('vesync discovery', () => {
  it('proposes the purifiers and humidifiers and never a Gateway', () => {
    const out = buildVeSyncCandidates({
      integrationId: 'int-1',
      accountName: 'Home',
      online: true,
      devices: [
        {
          kind: 'purifier',
          nativeId: 'cid-1',
          name: 'Living room',
          power: true,
          speedPercent: 50,
          preset: '',
          availablePresets: [],
          childLock: false,
          display: true,
          filterLifePercent: 80,
          online: true,
        },
        {
          kind: 'humidifier',
          nativeId: 'hum-1',
          name: 'Bedroom',
          power: true,
          currentHumidity: 41,
          targetHumidity: 55,
          mode: 'auto',
          availableModes: ['auto', 'manual', 'sleep'],
          minHumidity: 30,
          maxHumidity: 80,
          display: true,
          waterLacks: false,
          online: true,
        },
      ],
      adoptedDeviceIdByCid: {},
    })
    expect(out.map((c) => c.type)).toEqual([DeviceType.Fan, DeviceType.Humidifier])
    expect(out.map((c) => c.childNativeId)).not.toContain('account')
    expect(out[0]?.childNativeId).toBe('int-1:purifier:cid-1')
    expect(out[1]?.childNativeId).toBe('int-1:humidifier:hum-1')
    expect(out[1]?.capabilities).toEqual(['humidifier'])
  })
})
