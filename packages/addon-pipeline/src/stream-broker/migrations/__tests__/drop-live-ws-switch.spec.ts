import { defineAddonMigrations, MigrationCatalogueSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { STREAM_BROKER_SETTINGS_SEED } from '../__fixtures__/seed.js'
import { ADDON_MIGRATIONS, type StreamBrokerMigrationPorts } from '../index.js'

function store(seed: Readonly<Record<string, unknown>>) {
  let rows = { ...seed }
  const ports: StreamBrokerMigrationPorts = {
    settings: {
      read: async () => ({ store: rows }),
      write: async ({ patch }) => {
        rows = { ...rows, ...patch }
        return {}
      },
      deleteKeys: async ({ keys }) => {
        const removed = keys.filter((key) => key in rows)
        rows = Object.fromEntries(Object.entries(rows).filter(([key]) => !keys.includes(key)))
        return { removed }
      },
    },
  }
  const run = () =>
    Promise.all(defineAddonMigrations(ADDON_MIGRATIONS, ports).map((bound) => bound.execute()))
  return { run, rows: () => rows }
}

describe('the switch of the media socket plane, stored by an earlier version', () => {
  it('is removed, and what else is stored stays', async () => {
    const { run, rows } = store(STREAM_BROKER_SETTINGS_SEED)
    expect(await run()).toMatchObject([{ kind: 'procedure', result: { outcome: 'done' } }])
    expect(rows()).toEqual({ liveWsStreamsPerCamera: 5 })
    expect(await run()).toMatchObject([{ result: { outcome: 'already-done' } }])
  })

  it('is a well formed catalogue', () => {
    const metas = ADDON_MIGRATIONS.map((entry) => entry.meta)
    expect(MigrationCatalogueSchema.safeParse(metas).success).toBe(true)
  })
})
