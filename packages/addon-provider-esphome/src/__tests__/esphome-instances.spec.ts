/**
 * ESPHome integrations as typed records (planning#416, D1007), over the real in-memory records
 * engine: every board keeps its own encryption key and password, the board list reads and writes
 * the record, and a board left out of a save releases only its own secrets.
 */
import { makeInMemoryRecords, REDACTED_SECRET, recordSecretRef } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { EspConnection } from '../config.js'
import {
  buildEspBoardsStore,
  buildEspInstances,
  espConnectionsEntryKind,
} from '../esphome-instances.js'
import { EspIntegrationBoards, type EspBoardSessions } from '../esphome-integration-boards.js'
import { captureLogger } from './fake-ctx.js'

const ADDON = 'provider-esphome'
const KIND = espConnectionsEntryKind.name

function board(id: string, mark: string) {
  return {
    id,
    host: `${mark}.local`,
    port: 6053,
    name: `Board ${mark}`,
    encryptionKey: `KEY-${mark}`,
    password: `PW-${mark}`,
  }
}

const INTEGRATIONS = [
  { id: 'int_0041', addonId: ADDON, name: 'Upstairs' },
  { id: 'int_0042', addonId: ADDON, name: 'Garage' },
] as const

const BOARDS: Record<string, ReturnType<typeof board>[]> = {
  int_0041: [board('esp_a1', 'a1'), board('esp_a2', 'a2')],
  int_0042: [board('esp_b1', 'b1'), board('esp_b2', 'b2')],
}

async function setup() {
  const engine = makeInMemoryRecords(ADDON)
  await engine.records.declare({ connections: espConnectionsEntryKind })
  const handle = engine.records.kind(espConnectionsEntryKind)
  for (const integration of INTEGRATIONS) {
    await handle.put(
      {
        id: integration.id,
        data: { name: integration.name, boards: BOARDS[integration.id] ?? [] },
      },
      { ifRev: 0 },
    )
  }
  const instances = buildEspInstances(engine.records, { onChanged: async () => undefined })
  const store = buildEspBoardsStore(engine.records, instances)
  return { engine, handle, instances, store }
}

type World = Awaited<ReturnType<typeof setup>>

async function secretOf(w: World, integrationId: string, boardId: string, field: string) {
  const ref = recordSecretRef(ADDON, KIND, integrationId, `boards[${boardId}].${field}`)
  const answer = (await w.engine.secrets.resolve([ref]))[ref]
  return answer?.kind === 'value' ? answer.value : null
}

async function boardsOf(w: World, integrationId: string) {
  return (await w.handle.getResolved(integrationId))?.data.boards ?? []
}

describe('esphome integration records', () => {
  it('declares the board secrets as secret paths keyed by board id', () => {
    expect(espConnectionsEntryKind.declaration.secretPaths.sort()).toEqual([
      'boards[].encryptionKey',
      'boards[].password',
    ])
    expect(espConnectionsEntryKind.declaration.secretArrayKeys).toEqual({ boards: 'id' })
  })

  it('every board keeps its id and exactly its own secrets', async () => {
    const w = await setup()
    expect(await boardsOf(w, 'int_0041')).toEqual([board('esp_a1', 'a1'), board('esp_a2', 'a2')])
    expect(await boardsOf(w, 'int_0042')).toEqual([board('esp_b1', 'b1'), board('esp_b2', 'b2')])
    for (const [integrationId, id, mark] of [
      ['int_0041', 'esp_a1', 'a1'],
      ['int_0041', 'esp_a2', 'a2'],
      ['int_0042', 'esp_b1', 'b1'],
      ['int_0042', 'esp_b2', 'b2'],
    ] as const) {
      expect(await secretOf(w, integrationId, id, 'encryptionKey')).toBe(`KEY-${mark}`)
      expect(await secretOf(w, integrationId, id, 'password')).toBe(`PW-${mark}`)
    }
    // A board's key is never reachable under another integration or board.
    expect(await secretOf(w, 'int_0042', 'esp_a1', 'encryptionKey')).toBeNull()
  })

  it('stores no secret in the record body itself', async () => {
    const w = await setup()
    const stored = (await w.handle.get('int_0042'))?.data.boards ?? []
    expect(stored.map((b) => [b.encryptionKey, b.password])).toEqual([
      [REDACTED_SECRET, REDACTED_SECRET],
      [REDACTED_SECRET, REDACTED_SECRET],
    ])
  })
})

describe('the board list reads and writes the record', () => {
  it('reordering a save keeps every board on its own secrets', async () => {
    const w = await setup()
    const rows = await w.store.read('int_0041')
    await w.store.write('int_0041', rows.toReversed())
    expect((await boardsOf(w, 'int_0041')).map((b) => b.id)).toEqual(['esp_a2', 'esp_a1'])
    expect(await secretOf(w, 'int_0041', 'esp_a1', 'encryptionKey')).toBe('KEY-a1')
    expect(await secretOf(w, 'int_0041', 'esp_a2', 'password')).toBe('PW-a2')
  })

  it('a board left out of a save releases only its own secrets', async () => {
    const w = await setup()
    const rows = await w.store.read('int_0041')
    await w.store.write(
      'int_0041',
      rows.filter((r) => r['id'] !== 'esp_a1'),
    )
    expect(await secretOf(w, 'int_0041', 'esp_a1', 'encryptionKey')).toBeNull()
    expect(await secretOf(w, 'int_0041', 'esp_a1', 'password')).toBeNull()
    expect(await secretOf(w, 'int_0041', 'esp_a2', 'encryptionKey')).toBe('KEY-a2')
    expect(await secretOf(w, 'int_0042', 'esp_b1', 'encryptionKey')).toBe('KEY-b1')
  })

  it('a board with no key or password saves without one', async () => {
    const w = await setup()
    const rows = await w.store.read('int_0042')
    await w.store.write('int_0042', [
      ...rows,
      { id: 'esp_b3', host: 'b3.local', port: 6053, name: '', encryptionKey: '', password: '' },
    ])
    const saved = (await boardsOf(w, 'int_0042')).find((b) => b.id === 'esp_b3')
    expect(saved?.host).toBe('b3.local')
    expect(saved?.encryptionKey ?? '').toBe('')
    expect(await secretOf(w, 'int_0042', 'esp_b3', 'encryptionKey')).toBeNull()
  })

  it('the reconcile starts every board of a moved integration on its own key', async () => {
    const w = await setup()
    const live = new Map<string, EspConnection>()
    const sessions: EspBoardSessions = {
      list: () => [...live.keys()].map((id) => ({ id })),
      createEntry: async (_name, connection, options) => {
        live.set(options.id, connection)
      },
      updateEntry: async (id, connection) => {
        live.set(id, connection)
      },
      removeEntry: async (id) => {
        live.delete(id)
      },
      hasSameConnection: (id, c) => live.get(id)?.noisePsk === c.noisePsk,
    }
    const boards = new EspIntegrationBoards({
      addonId: ADDON,
      api: {
        listIntegrations: async () =>
          INTEGRATIONS.filter((i) => i.addonId === ADDON).map((i) => ({
            id: i.id,
            addonId: i.addonId,
            enabled: true,
          })),
      },
      store: w.store,
      sessions,
      cascadeRemoveDevices: async () => undefined,
      logger: captureLogger([]),
    })
    await boards.reconcile()
    expect([...live.entries()].map(([id, c]) => [id, c.noisePsk, c.password])).toEqual([
      ['esp_a1', 'KEY-a1', 'PW-a1'],
      ['esp_a2', 'KEY-a2', 'PW-a2'],
      ['esp_b1', 'KEY-b1', 'PW-b1'],
      ['esp_b2', 'KEY-b2', 'PW-b2'],
    ])
  })
})

describe('an integration whose form no longer lists boards', () => {
  it('keeps every saved board and its secrets when the instance is renamed', async () => {
    const w = await setup()
    expect(w.instances.instanceFormSchema).toBeDefined()
    const form = await w.instances.instanceFormSchema({ id: 'int_0042' })
    expect(form.sections.flatMap((s) => s.fields)).toEqual([])

    await w.instances.updateInstance({
      id: 'int_0042',
      name: 'Garage 2',
      values: {},
    })

    expect(await boardsOf(w, 'int_0042')).toEqual([board('esp_b1', 'b1'), board('esp_b2', 'b2')])
    expect(await secretOf(w, 'int_0042', 'esp_b1', 'encryptionKey')).toBe('KEY-b1')
  })
})
