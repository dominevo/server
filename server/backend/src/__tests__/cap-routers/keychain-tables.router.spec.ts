/**
 * What the keychain keeps is not served by the generic store methods of the API, to nobody and in no
 * way a call can name it (D1320). The keychain itself, inside the hub, does not come this way.
 */
import {
  dataStoreProviderCapability,
  type ISettingsStoreProvider,
  settingsStoreCapability,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildMountedCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const DOORS = [
  { cap: 'settings-store', methods: Object.keys(settingsStoreCapability.methods) },
  { cap: 'data-store-provider', methods: Object.keys(dataStoreProviderCapability.methods) },
] as const

const TABLES = [
  'keychain:secrets',
  'keychain:keys',
  'keychain:audit',
  'keychain:resets',
  'keychain:secrets-orphaned-1700000000000',
  'KeyChain:Secrets',
]

function doorOf(cap: string) {
  const reached: string[] = []
  const answers: Partial<ISettingsStoreProvider> = {
    count: async ({ collection }) => {
      reached.push(collection)
      return 3
    },
  }
  const provider = new Proxy(answers, {
    get: (target, name) =>
      Reflect.get(target, name) ?? (async () => void reached.push(String(name))),
  })
  return { router: buildMountedCapRouterForTest(cap, () => provider), reached }
}

describe.each(DOORS)('$cap on the API', ({ cap, methods }) => {
  it('has methods to look at', () => {
    expect(methods).toEqual(expect.arrayContaining(['query', 'upsert', 'deleteWhere', 'transact']))
  })

  it.each(methods)('%s serves no table of the keychain', async (method) => {
    const { router, reached } = doorOf(cap)
    for (const table of TABLES) {
      const [namespace, collection] = table.split(':')
      const named = [
        { collection: table },
        { namespace: '', collection: table },
        { namespace, collection },
        { collection: 'notes', guard: { collection: table }, ops: [] },
        { collection: 'notes', ops: [{ collection: 'notes' }, { collection: table }] },
        { namespace, ops: [{ collection }] },
      ]
      for (const input of named) {
        const outcome = await invokeProcedure(router, method, makeCtx('admin'), input)
        expect([input, outcome]).toMatchObject([input, { ok: false, code: 'FORBIDDEN' }])
      }
    }
    expect(reached).toEqual([])
  })

  it('serves the others as before, also one that only sounds like it', async () => {
    const { router, reached } = doorOf(cap)
    for (const collection of ['notes', 'keychains', 'my-addon:keychain:notes']) {
      const outcome = await invokeProcedure(router, 'count', makeCtx('admin'), { collection })
      expect(outcome).toEqual({ ok: true, value: 3 })
    }
    expect(reached).toEqual(['notes', 'keychains', 'my-addon:keychain:notes'])
  })
})
