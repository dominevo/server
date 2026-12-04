/**
 * A database that applied a hub migration whose code was removed keeps its ledger row. That row is
 * part of the known history: it is reported as it is (`applied`), never as `skipped-newer`, and it
 * raises no alert. A row this build has never heard of is still `skipped-newer`.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { ensureLedger } from '../migrations/migration-pass.js'
import { RETIRED_HUB_MIGRATION_IDS } from '../migrations/retired-hub-migrations.js'
import { type MigrationWorld, makeMigrationWorld } from './support/migration-world.js'

const worlds: MigrationWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((w) => w.cleanup()))
})

const UNKNOWN_ID = 'hub/2099-01-01-from-a-newer-build'

describe('retired hub migrations', () => {
  it('an applied row of a retired id stays applied; an unknown id is still newer than this build', async () => {
    const world = await makeMigrationWorld({
      hubCatalogue: [],
      seedBefore: (db) => {
        ensureLedger(db)
        const insert = db.prepare(
          `INSERT INTO _migrations (id, owner, level, seq, status, attempts, applied_at, code_version)
           VALUES (?, 'hub', 'hub-store', ?, 'applied', 1, 1, 'old')`,
        )
        RETIRED_HUB_MIGRATION_IDS.forEach((id, index) => insert.run(id, index + 1))
        insert.run(UNKNOWN_ID, 99)
      },
    })
    worlds.push(world)

    const ledger = await world.engine.listLedger()
    for (const id of RETIRED_HUB_MIGRATION_IDS) {
      expect(ledger.find((entry) => entry.id === id)?.status).toBe('applied')
    }
    expect(ledger.find((entry) => entry.id === UNKNOWN_ID)?.status).toBe('skipped-newer')
  })
})
