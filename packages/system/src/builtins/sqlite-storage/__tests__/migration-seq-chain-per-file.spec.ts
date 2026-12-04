/**
 * The `seq` chain of one owner stays inside one database file: a settings step above an `events`
 * step must not wait for it (the settings pass runs first and has never seen it), while a lower-seq
 * step of the SAME file still gates it. Two real passes over a real settings file.
 */
import {
  defineAddonMigrations,
  type MigrationMeta,
  runAddonMigrations,
  type AddonMigration,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import type { HubMigration } from '../migrations/migration-types.js'
import { recordingLogger } from './support/owned-files-harness.js'
import { makeMigrationWorld, type MigrationWorld } from './support/migration-world.js'

const BASE: MigrationMeta = {
  id: 't/base',
  owner: 'hub',
  level: 'hub-store',
  seq: 1,
  dependsOn: [],
  store: 'settings',
  scope: 'cluster',
  onFailure: 'tolerate',
  bodyKind: 'sql',
  description: 'A test step',
  fixtureMark: 'mark',
}

function step(
  id: string,
  seq: number,
  store: 'settings' | 'events',
  run: () => undefined,
): HubMigration {
  return {
    meta: {
      ...BASE,
      id,
      seq,
      dependsOn: [],
      store,
      onFailure: 'tolerate',
    },
    run,
  }
}

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

function statusOf(world: MigrationWorld, id: string): string | undefined {
  const row = world.db.prepare('SELECT status FROM _migrations WHERE id = ?').get(id)
  return typeof row === 'object' && row !== null ? String(Reflect.get(row, 'status')) : undefined
}

describe('migration seq chain is per file', () => {
  it('a settings step above an events step applies in the settings pass', async () => {
    const world = await makeMigrationWorld({
      hubCatalogue: [
        step('t/low-events', 1, 'events', () => undefined),
        step('t/high-settings', 2, 'settings', () => undefined),
      ],
    })
    worlds.push(world)
    expect(statusOf(world, 't/high-settings')).toBe('applied')
  })

  it('a lower-seq step of the SAME file still gates it', async () => {
    const world = await makeMigrationWorld({
      hubCatalogue: [
        step('t/low-events', 1, 'events', () => undefined),
        step('t/mid-settings', 2, 'settings', () => {
          throw new Error('boom')
        }),
        step('t/high-settings', 3, 'settings', () => undefined),
      ],
    })
    worlds.push(world)
    expect(statusOf(world, 't/mid-settings')).toBe('failed')
    expect(statusOf(world, 't/high-settings')).toBe('blocked')
  })
})

describe('the engine judges an addon step on the same per-file chain', () => {
  const entry = (seq: number, fails: boolean): AddonMigration<null> => ({
    meta: {
      ...BASE,
      id: `seq-spec/2026-12-03-step-${seq}`,
      owner: 'seq-spec',
      level: 'addon-state',
      seq,
      dependsOn: [],
      store: 'settings',
      bodyKind: 'procedure',
    },
    procedure: async () => {
      if (fails) throw new Error('boom')
      return { outcome: 'done', summary: {} }
    },
  })

  // The events file is not open in this world, so the cross-file branch of the engine is proved
  // only through the hub pass above; here the in-file gate of the engine is.
  it('a failed lower step of the SAME file blocks the higher one', async () => {
    const world = await makeMigrationWorld({ hubCatalogue: [] })
    worlds.push(world)
    const report = await runAddonMigrations(
      world.hostFor('seq-spec'),
      defineAddonMigrations([entry(1, true), entry(2, false)], null),
      recordingLogger([]),
    )

    expect(report.failed).toContain('seq-spec/2026-12-03-step-1')
    expect(report.blocked).toContain('seq-spec/2026-12-03-step-2')
    expect(report.applied).not.toContain('seq-spec/2026-12-03-step-2')
  })
})
