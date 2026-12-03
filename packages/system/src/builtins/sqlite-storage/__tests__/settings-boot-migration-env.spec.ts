/**
 * The hub steps see `<nodeDataDir>/addons` on the REAL boot path of `sqlite-settings`: the addon is
 * initialised over a data dir holding an orphaned `auth` passkey row and an installed `auth` group,
 * and the step that needs the installed manifests places the row. With the deps line removed the
 * step fails (no addons directory) and the row stays under `auth`. The worker thread builds its env
 * from the same `hubMigrationEnvOf`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AddonContext, IScopedLogger } from '@dominevo/types'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteSettingsAddon } from '../sqlite-settings.addon.js'
import { hubMigrationEnvOf } from '../migrations/migration-types.js'
import { integrationRegistryRecordKinds } from '../integration-record-kinds.js'
import { declareKind, ensureRecordsSchema } from '../records/records-catalog.js'

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

function makeLogger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

describe('sqlite-settings hands the installed addons directory to the hub steps', () => {
  it('boots over an orphaned group row and the step, seeing the manifests, places it', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'settings-boot-env-'))
    roots.push(root)
    const dataDir = path.join(root, 'addons-data', 'sqlite-settings')
    mkdirSync(dataDir, { recursive: true })
    mkdirSync(path.join(root, 'addons', 'addon-auth'), { recursive: true })
    writeFileSync(
      path.join(root, 'addons', 'addon-auth', 'package.json'),
      JSON.stringify({
        name: 'addon-auth',
        dominevo: {
          addons: [
            { id: 'auth-oidc', execution: { group: 'auth' } },
            { id: 'auth-webauthn', execution: { group: 'auth' } },
          ],
        },
      }),
    )
    const seed = new Database(path.join(dataDir, 'dominevo.db'))
    ensureRecordsSchema(seed)
    const declaration = integrationRegistryRecordKinds.integrations.declaration
    const orphan = declareKind(seed, 'auth', 'passkeys', declaration, undefined).row.kindId
    declareKind(seed, 'auth-webauthn', 'passkeys', declaration, undefined)
    seed
      .prepare(
        'INSERT INTO records(kind_id, id, rev, updated_at, data) VALUES (?, \'p1\', 1, 100, jsonb(\'{"mark":"P"}\'))',
      )
      .run(orphan)
    seed.close()

    const addon = new SqliteSettingsAddon()
    const ctx = {
      id: 'sqlite-settings',
      dataDir,
      nodeDataDir: root,
      logger: makeLogger(),
      eventBus: { subscribe: () => () => undefined },
      settings: { readAddonStore: async () => ({}) },
    }
    await addon.initialize(ctx as unknown as AddonContext)
    await addon.shutdown()

    const db = new Database(path.join(dataDir, 'dominevo.db'), { readonly: true })
    const owners = db
      .prepare(
        'SELECT k.owner AS owner FROM records r JOIN _record_kinds k ON k.kind_id = r.kind_id WHERE r.id = ?',
      )
      .all('p1')
    db.close()
    expect(owners).toEqual([{ owner: 'auth-webauthn' }])
  }, 60_000)

  it('the worker thread and the inline file build the same env from the spec string', () => {
    expect(hubMigrationEnvOf('/node/addons')).toEqual({ addonsDir: '/node/addons' })
    expect(hubMigrationEnvOf(undefined)).toEqual({ addonsDir: null })
  })
})
