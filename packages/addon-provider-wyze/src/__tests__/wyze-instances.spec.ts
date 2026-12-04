/**
 * Wyze integrations are `connections` records (planning#416, D1007): the addon's runtime reads the
 * record, credentials included, and the secrets never sit in the stored data.
 */
import { makeInMemoryRecords, REDACTED_SECRET } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  buildWyzeConnectionTestProvider,
  type WyzeCloudFacadeFactory,
} from '../wyze-connection-test.js'
import { buildWyzeInstances, wyzeCredentialsOf, wyzeRecordKinds } from '../wyze-instances.js'

const ADDON = 'provider-wyze'
const MARK_EMAIL = 'marked@spec.example'
const PASSWORD = 'wyze-password-the-spec-must-see-again'
const SECRET = 'wyze-api-key-the-spec-must-see-again'

async function world() {
  const mem = makeInMemoryRecords(ADDON)
  await mem.records.declare(wyzeRecordKinds)
  await mem.records.kind(wyzeRecordKinds.connections).put(
    {
      id: 'int_0001',
      data: {
        name: 'Account',
        email: MARK_EMAIL,
        password: PASSWORD,
        apiKey: SECRET,
        apiId: 'marked-key-id',
      },
    },
    { ifRev: 0 },
  )
  // A Wyze cloud that accepts exactly one password and one API key; records every login.
  const seen: Array<{ email: string; password: string; apiKey: string }> = []
  const makeCloud: WyzeCloudFacadeFactory = (credentials) => {
    seen.push({
      email: credentials.email,
      password: credentials.password,
      apiKey: credentials.apiKey,
    })
    return {
      ensureSession: async () => {
        if (credentials.password !== PASSWORD || credentials.apiKey !== SECRET) {
          throw new Error('Wyze login failed (invalid credentials)')
        }
      },
      getCameraList: async () => [],
    }
  }
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  const tester = buildWyzeConnectionTestProvider({ makeCloud, logger: logger as never })
  const instances = buildWyzeInstances(mem.records, { onChanged: async () => undefined, tester })
  return { mem, instances, seen }
}

describe('wyze integration instances', () => {
  it('the runtime reads the credentials from the record, secrets included', async () => {
    const w = await world()
    const read = await wyzeCredentialsOf(w.instances, 'int_0001')
    expect(read).toEqual({
      email: MARK_EMAIL,
      password: PASSWORD,
      apiKey: SECRET,
      apiId: 'marked-key-id',
    })
    const stored = JSON.stringify(w.mem.tables.get('connections')?.get('int_0001')?.data)
    expect(stored).not.toContain(SECRET)
    expect(stored).not.toContain(PASSWORD)
  })

  it('reads no connection from a record without credentials', async () => {
    const w = await world()
    await w.instances.createInstance({ id: 'int_0009', name: 'Empty' })
    expect(await wyzeCredentialsOf(w.instances, 'int_0009')).toBeNull()
    expect(await wyzeCredentialsOf(w.instances, 'int_0404')).toBeNull()
  })
})

describe('wyze testInstance', () => {
  it('offers the Test action', async () => {
    const w = await world()
    expect((await w.instances.describe()).canTest).toBe(true)
  })

  it('a stored instance is tested with its keychain password and API key when the form does not retype them', async () => {
    const w = await world()
    const result = await w.instances.testInstance({
      id: 'int_0001',
      values: {
        email: MARK_EMAIL,
        password: REDACTED_SECRET,
        apiKey: REDACTED_SECRET,
        apiId: 'marked-key-id',
      },
    })
    expect(result).toMatchObject({ success: true, status: 'validated' })
    expect(w.seen.at(-1)).toEqual({ email: MARK_EMAIL, password: PASSWORD, apiKey: SECRET })
  })

  it('a draft with a wrong password is rejected', async () => {
    const w = await world()
    const result = await w.instances.testInstance({
      id: null,
      values: { email: 'a@example.com', password: 'wrong', apiKey: SECRET, apiId: 'k' },
    })
    expect(result).toMatchObject({ success: false, status: 'rejected' })
    expect(w.seen.at(-1)?.password).toBe('wrong')
  })
})
