/**
 * Homematic CCUs as typed records (planning#416, D1007): each integration's OWN connection and WebUI
 * password live in its record, and the reconciler reads the record.
 */
import { makeInMemoryRecords, REDACTED_SECRET } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { buildConnectionFormSchema, connectionFromSettings } from '../config.js'
import {
  buildHomematicConnectionTestProvider,
  CcuProbeError,
  type CcuProbeInput,
} from '../homematic-connection-test.js'
import {
  buildHomematicInstances,
  homematicConnectionsEntryKind,
  homematicRecordKinds,
  knownCcuHostsOf,
  readCcuConnection,
  readCcuSysVarCatalog,
  readCcuSysVarPicks,
  settingsReadOf,
} from '../homematic-instances.js'
const ADDON = 'provider-homematic'
const SECRETS = homematicConnectionsEntryKind.declaration.secretPaths

describe('homematic integration records', () => {
  it('declares one connections kind with the WebUI password as its only secret', () => {
    expect(Object.keys(homematicRecordKinds)).toEqual(['connections'])
    expect(SECRETS).toEqual(['password'])
  })

  it('a record connects as configured: it parses to the connection the reconciler uses', async () => {
    const engine = makeInMemoryRecords(ADDON)
    await engine.records.declare(homematicRecordKinds)
    const instances = buildHomematicInstances(engine.records, {
      onChanged: async () => undefined,
      tester: {
        testSettings: async () => ({
          outcome: 'inconclusive',
          error: 'unused',
        }),
      },
    })
    await engine.records.kind(homematicConnectionsEntryKind).put(
      {
        id: 'int_0021',
        data: homematicConnectionsEntryKind.schema.parse({
          name: 'House CCU',
          host: '10.0.21.1',
          enableHmipRf: true,
          enableBidcosRf: true,
          enableGroups: false,
          username: 'user-21',
          password: 'secret-of-0021',
          callbackHost: '10.0.21.9',
          callbackPort: 2221,
          tls: true,
        }),
      },
      { ifRev: 0 },
    )
    expect((await readCcuConnection(instances, 'int_0021')).connection).toMatchObject({
      host: '10.0.21.1',
      enableBidcosRf: true,
      enableGroups: false,
      username: 'user-21',
      password: 'secret-of-0021',
      callbackHost: '10.0.21.9',
      callbackPort: 2221,
      tls: true,
    })
  })
})

describe('homematic reconciler reads the record', () => {
  it('a record with its secrets read is a usable connection', () => {
    const stored = settingsReadOf({
      id: 'int_0021',
      body: { name: 'C', host: '10.0.21.1', password: 'pw' },
      enabled: true,
      secrets: 'resolved',
    })
    expect(stored.secretsLocked).toBe(false)
    expect(connectionFromSettings(stored.values)?.password).toBe('pw')
  })

  it('a record whose secrets the keychain could not serve is locked, never an empty password', () => {
    const stored = settingsReadOf({
      id: 'int_0021',
      body: { name: 'C', host: '10.0.21.1' },
      enabled: true,
      secrets: 'unavailable',
    })
    expect(stored.secretsLocked).toBe(true)
  })

  it('an absent record reads as no usable connection', () => {
    expect(connectionFromSettings(settingsReadOf(null).values)).toBeNull()
  })
})

describe('homematic readers go through the record', () => {
  async function engineWith(boards: Record<string, Record<string, unknown>>) {
    const engine = makeInMemoryRecords(ADDON)
    await engine.records.declare(homematicRecordKinds)
    const instances = buildHomematicInstances(engine.records, {
      onChanged: async () => undefined,
      tester: {
        testSettings: async () => ({
          outcome: 'inconclusive',
          error: 'unused',
        }),
      },
    })
    const handle = engine.records.kind(homematicConnectionsEntryKind)
    for (const [id, body] of Object.entries(boards)) {
      await handle.put({ id, data: homematicConnectionsEntryKind.schema.parse(body) }, { ifRev: 0 })
    }
    return instances
  }

  it('a connection comes from the record with its own WebUI password', async () => {
    const instances = await engineWith({
      int_0021: {
        name: 'House',
        host: '10.0.21.1',
        username: 'u21',
        password: 'pw-21',
      },
      int_0022: {
        name: 'Garage',
        host: '10.0.22.1',
        username: 'u22',
        password: 'pw-22',
      },
    })
    expect((await readCcuConnection(instances, 'int_0021')).connection).toMatchObject({
      host: '10.0.21.1',
      username: 'u21',
      password: 'pw-21',
    })
    expect((await readCcuConnection(instances, 'int_0022')).connection).toMatchObject({
      host: '10.0.22.1',
      password: 'pw-22',
    })
    expect((await readCcuConnection(instances, 'int_0404')).connection).toBeNull()
  })

  it('discovery leaves out the hosts of the CCUs already set up, and skips an unreadable one', async () => {
    const instances = await engineWith({
      int_0021: { name: 'House', host: '10.0.21.1' },
      int_0022: { name: 'Garage', host: '10.0.22.1' },
    })
    const unreadable: string[] = []
    const hosts = await knownCcuHostsOf({
      instances: {
        readResolved: async (id) => {
          if (id === 'int_0023') throw new Error('records engine unreachable')
          return instances.readResolved(id)
        },
      },
      integrationIds: ['int_0021', 'int_0022', 'int_0023', 'int_0404'],
      onUnreadable: (id) => unreadable.push(id),
    })
    expect(hosts).toEqual(['10.0.21.1', '10.0.22.1'])
    expect(unreadable).toEqual(['int_0023'])
  })
})

describe('homematic testInstance', () => {
  async function testWorld() {
    const engine = makeInMemoryRecords(ADDON)
    await engine.records.declare(homematicRecordKinds)
    // A CCU whose WebUI accepts exactly one password; records every probe.
    const seen: CcuProbeInput[] = []
    const probe = async (input: CcuProbeInput) => {
      seen.push(input)
      if (input.password !== 'pw-ok') throw new CcuProbeError('bad-credentials', 'refused')
      return { interfaces: ['HmIP-RF'], namesUnlocked: true }
    }
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    }
    const tester = buildHomematicConnectionTestProvider({
      logger: logger as never,
      probe,
    })
    const instances = buildHomematicInstances(engine.records, {
      onChanged: async () => undefined,
      tester,
    })
    await engine.records.kind(homematicConnectionsEntryKind).put(
      {
        id: 'int_0031',
        data: homematicConnectionsEntryKind.schema.parse({
          name: 'House',
          host: '10.0.31.1',
          username: 'u31',
          password: 'pw-ok',
        }),
      },
      { ifRev: 0 },
    )
    return { instances, seen }
  }

  it('offers the Test action', async () => {
    const w = await testWorld()
    expect((await w.instances.describe()).canTest).toBe(true)
  })

  it('a stored CCU is tested with its keychain password when the form does not retype it', async () => {
    const w = await testWorld()
    const result = await w.instances.testInstance({
      id: 'int_0031',
      values: { host: '10.0.31.1', username: 'u31', password: REDACTED_SECRET },
    })
    expect(result).toMatchObject({ success: true, status: 'validated' })
    expect(w.seen.at(-1)).toMatchObject({
      host: '10.0.31.1',
      username: 'u31',
      password: 'pw-ok',
    })
  })

  it('a draft with a wrong WebUI password is rejected', async () => {
    const w = await testWorld()
    const result = await w.instances.testInstance({
      id: null,
      values: { host: '10.0.31.1', username: 'u31', password: 'wrong' },
    })
    expect(result).toMatchObject({ success: false, status: 'rejected' })
    expect(w.seen.at(-1)?.password).toBe('wrong')
  })
})

describe('the system variable pick list (planning#970)', () => {
  async function stored(data: Record<string, unknown>) {
    const engine = makeInMemoryRecords(ADDON)
    await engine.records.declare(homematicRecordKinds)
    const instances = buildHomematicInstances(engine.records, {
      onChanged: async () => undefined,
      tester: {
        testSettings: async () => ({
          outcome: 'inconclusive',
          error: 'unused',
        }),
      },
    })
    await engine.records.kind(homematicConnectionsEntryKind).put({
      id: 'int_1',
      data: homematicConnectionsEntryKind.schema.parse({
        name: 'House',
        host: '10.0.0.1',
        ...data,
      }),
    })
    return instances
  }

  it('is empty unless the operator picked something', async () => {
    const instances = await stored({})
    expect(await readCcuSysVarPicks(instances, 'int_1')).toEqual([])
    expect(await readCcuSysVarPicks(instances, 'int_404')).toEqual([])
  })

  it('reads the picked ids and the offered catalog as stored', async () => {
    const instances = await stored({
      systemVariables: ['1001', '1002'],
      systemVariableCatalog: [
        { value: '1002', label: 'Grid power' },
        { value: '1001', label: 'Presence' },
      ],
    })
    expect(await readCcuSysVarPicks(instances, 'int_1')).toEqual(['1001', '1002'])
    expect(await readCcuSysVarCatalog(instances, 'int_1')).toEqual([
      { value: '1002', label: 'Grid power' },
      { value: '1001', label: 'Presence' },
    ])
  })

  it('a pick list never changes what counts as the connection', async () => {
    expect(
      connectionFromSettings({
        host: '10.0.0.1',
        systemVariables: ['Presence'],
      }),
    ).toEqual(connectionFromSettings({ host: '10.0.0.1' }))
  })

  it('the form offers a multiselect fed from the stored catalog, and the catalog is not a field', () => {
    const fields = buildConnectionFormSchema().sections.flatMap((section) => section.fields)
    const picker = fields.find((field) => field.key === 'systemVariables')
    expect(picker).toMatchObject({
      type: 'multiselect',
      optionsFrom: 'systemVariableCatalog',
    })
    expect(fields.some((field) => field.key === 'systemVariableCatalog')).toBe(false)
  })
})
