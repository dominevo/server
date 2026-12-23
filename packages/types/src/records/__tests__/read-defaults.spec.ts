/**
 * A body stored before a field with a `.default()` existed is read WITH that
 * field. The stored body is written through an OLD version of the kind and read
 * through the NEW one: the case no spec saw while the in-memory records were
 * always written with the new schema.
 */
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { makeInMemoryRecords } from '../in-memory-records.js'
import { defineRecordKinds } from '../record-kind.js'
import { ReadDefaults } from '../record-read-defaults.js'
import { createRecordsAccess, type RecordsTransport } from '../records-access.js'
import type { RecordView } from '../../capabilities/records.cap.js'

const SPEC = {
  class: 'config',
  writeTrigger: 'an operator saves the item',
  retention: { none: 'operator data' },
} as const

const OldItem = z.object({ name: z.string(), address: z.string() }).strict()
const NewItem = z.object({
  name: z.string(),
  address: z.string(),
  label: z.string().default(''),
  enabled: z.boolean().default(true),
  stamp: z.number().default(() => Date.now() + Math.random()),
  seenAt: z.number().default(() => Date.now()),
  createdAt: z.string().default(() => new Date().toISOString()),
  opts: z.object({ retries: z.number().default(3) }).default({ retries: 3 }),
  rows: z.array(z.object({ id: z.string(), weight: z.number().default(1) })).default([]),
  token: z.string().meta({ secret: true }).default(''),
})

const old = defineRecordKinds({ item: { ...SPEC, schema: OldItem } }).item
const next = defineRecordKinds({ item: { ...SPEC, schema: NewItem } }).item

describe('a record read through a kind that gained defaulted fields', () => {
  it('in-memory records: the old body comes back with the defaults', async () => {
    const world = makeInMemoryRecords('spec')
    await world.records.declare({ item: old })
    await world.records.kind(old).put({ id: 'a', data: { name: 'n', address: 'x' } })
    await world.records.declare({ item: next })
    const row = await world.records.kind(next).get('a')
    expect(row?.data.label).toBe('')
    expect(row?.data.enabled).toBe(true)
    expect(row?.data.opts).toEqual({ retries: 3 })
    expect(row?.data.rows).toEqual([])
    const page = await world.records.kind(next).query({})
    expect(page.records[0]?.data.enabled).toBe(true)
    const many = await world.records.kind(next).getMany(['a'])
    expect(many[0]?.data.label).toBe('')
  })

  it('does not write anything back, nor mutate the stored view', async () => {
    const world = makeInMemoryRecords('spec')
    await world.records.declare({ item: old })
    await world.records.kind(old).put({ id: 'a', data: { name: 'n', address: 'x' } })
    const before = JSON.stringify([...(world.tables.get('item')?.values() ?? [])])
    await world.records.kind(next).get('a')
    expect(JSON.stringify([...(world.tables.get('item')?.values() ?? [])])).toBe(before)
  })

  it('a factory default (an id, a timestamp) is not invented for a stored record', async () => {
    const world = makeInMemoryRecords('spec')
    await world.records.declare({ item: old })
    await world.records.kind(old).put({ id: 'a', data: { name: 'n', address: 'x' } })
    const row = await world.records.kind(next).get('a')
    expect(row?.data.stamp).toBeUndefined()
  })

  it('a random factory is never invented, not even on the first read', async () => {
    let calls = 0
    const plain = z.object({ name: z.string() })
    const grown = plain.extend({ token: z.string().default(() => `id-${++calls}`) })
    const defaults = new ReadDefaults(grown)
    const report = { filled: new Set<string>() }
    expect(defaults.fill({ name: 'n' }, report)).toEqual({ name: 'n' })
    expect(report.filled.size).toBe(0)
  })

  it('a clock factory is never invented, on the first read nor after the clock moved', async () => {
    const world = makeInMemoryRecords('spec')
    await world.records.declare({ item: old })
    await world.records.kind(old).put({ id: 'a', data: { name: 'n', address: 'x' } })
    const handle = world.records.kind(next)
    const first = await handle.get('a')
    expect(first?.data.seenAt).toBeUndefined()
    expect(first?.data.createdAt).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 5))
    const later = await handle.get('a')
    expect(later?.data.seenAt).toBeUndefined()
    expect(later?.data.createdAt).toBeUndefined()
    expect(later?.data.label).toBe('')
    expect(later?.data.enabled).toBe(true)
  })

  it('a clock that moves while the plan is built does not confirm a clock factory', () => {
    let now = 1_798_000_000_000
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      let samples = 0
      const grown = z.object({
        name: z.string(),
        seenAt: z.number().default(() => {
          // The tick falls between the start of the build and the first sample.
          if (samples++ === 0) now += 1
          return now
        }),
      })
      const defaults = new ReadDefaults(grown)
      const report = { filled: new Set<string>() }
      expect(defaults.fill({ name: 'n' }, report)).toEqual({ name: 'n' })
      now += 5
      expect(defaults.fill({ name: 'n' }, report)).toEqual({ name: 'n' })
    } finally {
      clock.mockRestore()
    }
  })

  it('does not block the event loop to tell a value from a factory', async () => {
    const world = makeInMemoryRecords('spec')
    await world.records.declare({ item: old })
    await world.records.kind(old).put({ id: 'a', data: { name: 'n', address: 'x' } })
    const handle = world.records.kind(next)
    const spins = Date.now
    let calls = 0
    Date.now = () => {
      calls += 1
      return spins()
    }
    try {
      await handle.get('a')
    } finally {
      Date.now = spins
    }
    // A clock spin would read the clock thousands of times in one millisecond.
    expect(calls).toBeLessThan(200)
  })

  it('a body the schema no longer accepts is returned as stored, and a stored value is kept', () => {
    const stored = {
      name: 7,
      extra: 'kept',
      enabled: false,
      opts: {},
      rows: [{ id: 'r' }],
    }
    const view: RecordView = {
      id: 'a',
      deviceId: null,
      at: null,
      expiresAt: null,
      rev: 1,
      updatedAt: 1,
      data: stored,
    }
    const transport = stubTransport(view)
    const records = createRecordsAccess({
      owner: 'spec',
      transport,
      secrets: null,
    })
    return records
      .kind(next)
      .get('a')
      .then((row) => {
        expect(row?.data).toMatchObject({
          name: 7,
          extra: 'kept',
          enabled: false,
          label: '',
          opts: { retries: 3 },
          rows: [{ id: 'r', weight: 1 }],
        })
        expect(stored).toEqual({
          name: 7,
          extra: 'kept',
          enabled: false,
          opts: {},
          rows: [{ id: 'r' }],
        })
      })
  })

  it('logs once per kind at debug, naming the kind and the fields, never a value', async () => {
    const view: RecordView = {
      id: 'a',
      deviceId: null,
      at: null,
      expiresAt: null,
      rev: 1,
      updatedAt: 1,
      data: { name: 'secret-looking-name', address: 'x' },
    }
    const lines: { message: string; meta: unknown }[] = []
    const records = createRecordsAccess({
      owner: 'spec',
      transport: stubTransport(view),
      secrets: null,
      logger: {
        warn: () => undefined,
        debug: (message, extras) => lines.push({ message, meta: extras?.meta }),
      },
    })
    await records.kind(next).get('a')
    await records.kind(next).get('a')
    expect(lines).toHaveLength(1)
    expect(JSON.stringify(lines)).toContain('item')
    expect(JSON.stringify(lines)).not.toContain('secret-looking-name')
  })
})

function stubTransport(view: RecordView): RecordsTransport {
  const refuse = async (): Promise<never> => {
    throw new Error('not used by this spec')
  }
  return {
    declareKinds: refuse,
    get: async () => view,
    getMany: async () => [view],
    query: async () => ({ records: [view], nextCursor: null }),
    put: refuse,
    putMany: refuse,
    patch: refuse,
    delete: refuse,
    deleteMany: refuse,
    count: refuse,
    histogram: refuse,
    aggregate: refuse,
    deleteWhere: refuse,
    allocateId: refuse,
    secretRefs: refuse,
    transact: refuse,
    deleteDevice: refuse,
  }
}
