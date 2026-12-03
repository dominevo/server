/**
 * The secret re-home is gated on the hub step that moves the rows: through the REAL migration
 * engine, with the step not applied it is blocked and reads nothing (it must not record itself
 * applied after looking at an empty kind); with the hub step applied it runs.
 */
import { defineAddonMigrations, runAddonMigrations } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { RECORDS_GROUP_OWNER_REHOME_MIGRATION } from '../../../../../system/src/migrations/hub/2026-12-03-records-group-owner-rehome.js'
import { recordingLogger } from '../../../../../system/src/builtins/sqlite-storage/__tests__/support/owned-files-harness.js'
import {
  makeMigrationWorld,
  type MigrationWorld,
} from '../../../../../system/src/builtins/sqlite-storage/__tests__/support/migration-world.js'
import { ADDON_MIGRATIONS, REHOME_GROUP_SECRETS_ID } from '../index.js'
import type { RehomeSecretPorts } from '../rehome-group-secrets.js'

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

function spyPorts(): { ports: RehomeSecretPorts; reads: () => number } {
  let reads = 0
  return {
    reads: () => reads,
    ports: {
      readSecretRows: async () => {
        reads += 1
        return []
      },
      writeSecrets: async () => undefined,
      readBack: async () => null,
    },
  }
}

describe('auth-oidc rehome-group-secrets is gated on the hub step', () => {
  it('declares the hub step as its dependency', () => {
    expect(ADDON_MIGRATIONS[0]?.meta.dependsOn).toEqual([
      RECORDS_GROUP_OWNER_REHOME_MIGRATION.meta.id,
    ])
  })

  it('hub step not applied: blocked, reads nothing, not recorded applied', async () => {
    const world = await makeMigrationWorld({ hubCatalogue: [] })
    worlds.push(world)
    const { ports, reads } = spyPorts()

    const report = await runAddonMigrations(
      world.hostFor('auth-oidc'),
      defineAddonMigrations(ADDON_MIGRATIONS, ports),
      recordingLogger([]),
    )

    expect(report.applied).not.toContain(REHOME_GROUP_SECRETS_ID)
    expect(report.blocked).toContain(REHOME_GROUP_SECRETS_ID)
    expect(reads()).toBe(0)
  })

  it('hub step applied: the procedure runs', async () => {
    const world = await makeMigrationWorld({
      hubCatalogue: [RECORDS_GROUP_OWNER_REHOME_MIGRATION],
      installed: [{ dir: 'auth', addons: [{ id: 'auth-oidc', group: 'auth' }] }],
    })
    worlds.push(world)
    const { ports, reads } = spyPorts()

    const report = await runAddonMigrations(
      world.hostFor('auth-oidc'),
      defineAddonMigrations(ADDON_MIGRATIONS, ports),
      recordingLogger([]),
    )

    expect(report.applied).toContain(REHOME_GROUP_SECRETS_ID)
    expect(reads()).toBe(1)
  })
})
