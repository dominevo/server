/**
 * The hub migration that moves records still owned by a runner GROUP id to the member addon that
 * declares the kind (planning#896): run by the real engine over a real SQLite file with the real
 * `records` layout, with the addon manifests on disk as the only group authority. The `auth` group
 * is the case that was lost: a sign-in connection (with a secret marker) and a passkey under the
 * owner `auth`, the target kinds declared and EMPTY.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import {
  RECORDS_GROUP_OWNER_REHOME_MIGRATION,
  RECORDS_GROUP_OWNER_REHOME_MIGRATION_ID,
} from '../../../migrations/hub/2026-12-03-records-group-owner-rehome.js'
import { MigrationEngine } from '../migrations/migration-engine.js'
import { openOwnedSqliteFile } from '../owned-sqlite-file.js'
import { declareKind, ensureRecordsSchema } from '../records/records-catalog.js'
import { integrationRegistryRecordKinds } from '../integration-record-kinds.js'
import { SqliteSnapshotter } from '../sqlite-snapshotter.js'
import { makeHarness, recordingLogger, type Harness } from './support/owned-files-harness.js'

const SNAPSHOT_WORKER = fileURLToPath(new URL('../sqlite-snapshot-worker.ts', import.meta.url))
const MARKER = {
  $secret: 'secret://auth/row/records%3Aoidc-provider/authentik/clientSecret',
  v: 1,
}

let h: Harness
let addonsDir: string

afterEach(() => {
  h.cleanup()
  rmSync(addonsDir, { recursive: true, force: true })
})

/** One installed package declaring the given addons, each with its execution group, if any. */
function installPackage(name: string, addons: readonly { id: string; group?: string }[]): void {
  const dir = path.join(addonsDir, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name,
      dominevo: {
        addons: addons.map((a) => ({
          id: a.id,
          ...(a.group === undefined ? {} : { execution: { group: a.group } }),
        })),
      },
    }),
  )
}

interface Seed {
  readonly owner: string
  readonly kind: string
  readonly id?: string
  readonly data?: Record<string, unknown>
}

/** A row-less seed only DECLARES the kind (the addon booted once and registered it). */
function seedDb(rows: readonly Seed[]): void {
  const db = new Database(h.pathOf('settings'))
  ensureRecordsSchema(db)
  const declaration = integrationRegistryRecordKinds.integrations.declaration
  const insert = db.prepare(
    'INSERT INTO records(kind_id, id, rev, updated_at, data) VALUES (?, ?, 1, 100, jsonb(?))',
  )
  const declared = new Map<string, number>()
  for (const r of rows) {
    const key = `${r.owner}/${r.kind}`
    const kindId =
      declared.get(key) ?? declareKind(db, r.owner, r.kind, declaration, undefined).row.kindId
    declared.set(key, kindId)
    if (r.id !== undefined) insert.run(kindId, r.id, JSON.stringify(r.data ?? {}))
  }
  db.close()
}

function stored(): Record<string, unknown> {
  const db = new Database(h.pathOf('settings'), { readonly: true })
  try {
    const out: Record<string, unknown> = {}
    const rows = db
      .prepare(
        'SELECT k.owner AS owner, k.kind AS kind, r.id AS id, json(r.data) AS data FROM records r JOIN _record_kinds k ON k.kind_id = r.kind_id',
      )
      .all() as { owner: string; kind: string; id: string; data: string }[]
    for (const row of rows) out[`${row.owner}/${row.kind}/${row.id}`] = JSON.parse(row.data)
    return out
  } finally {
    db.close()
  }
}

function kindKeys(): string[] {
  const db = new Database(h.pathOf('settings'), { readonly: true })
  try {
    return (
      db.prepare('SELECT owner, kind FROM _record_kinds ORDER BY owner, kind').all() as {
        owner: string
        kind: string
      }[]
    ).map((r) => `${r.owner}/${r.kind}`)
  } finally {
    db.close()
  }
}

function ledgerNote(): Record<string, unknown> {
  const db = new Database(h.pathOf('settings'), { readonly: true })
  try {
    const row = db
      .prepare('SELECT status, plan_summary FROM _migrations WHERE id = ?')
      .get(RECORDS_GROUP_OWNER_REHOME_MIGRATION_ID) as
      | { status: string; plan_summary: string | null }
      | undefined
    expect(row?.status).toBe('applied')
    return JSON.parse(row?.plan_summary ?? '{}') as Record<string, unknown>
  } finally {
    db.close()
  }
}

async function runPass(bootId: string, dir: string | null = addonsDir): Promise<void> {
  const catalogue = [RECORDS_GROUP_OWNER_REHOME_MIGRATION]
  const engine = new MigrationEngine({
    logger: recordingLogger(h.lines, 'Migrations'),
    catalogue,
    codeVersion: '1.0.0',
    bootId,
    snapshotterFor: (livePath) =>
      new SqliteSnapshotter({
        livePath,
        logger: recordingLogger(h.lines, 'Snapshot'),
        workerPath: SNAPSHOT_WORKER,
        workerExecArgv: ['--import', 'tsx'],
      }),
  })
  const file = await openOwnedSqliteFile(h.specOf('settings'), {
    ...h.deps,
    migrationCatalogue: catalogue,
    ...(dir === null ? {} : { addonsDir: dir }),
    afterOpen: async (opened) => {
      await engine.runFile({
        databaseId: opened.databaseId,
        livePath: opened.livePath,
        call: (op, input) => opened.migrate(op, input),
      })
    },
  })
  await file.stop()
}

function arrange(): void {
  h = makeHarness()
  addonsDir = mkdtempSync(path.join(tmpdir(), 'rehome-addons-'))
  installPackage('addon-auth', [
    { id: 'auth-oidc', group: 'auth' },
    { id: 'auth-webauthn', group: 'auth' },
  ])
  installPackage('addon-solo', [{ id: 'solo-addon' }])
}

describe('hub migration: records under a runner group id move to the member addon', () => {
  it('the auth case: an orphan row with a secret marker lands in the EMPTY target kind, marker untouched', async () => {
    arrange()
    seedDb([
      {
        owner: 'auth',
        kind: 'oidc-provider',
        id: 'authentik',
        data: { mark: 'M-oidc', clientSecret: MARKER },
      },
      { owner: 'auth-oidc', kind: 'oidc-provider' },
    ])
    await runPass('boot-1')
    const after = stored()
    expect(after['auth-oidc/oidc-provider/authentik']).toEqual({
      mark: 'M-oidc',
      clientSecret: MARKER,
    })
    expect(Object.keys(after)).toEqual(['auth-oidc/oidc-provider/authentik'])
    expect(kindKeys()).toEqual(['auth-oidc/oidc-provider'])
  }, 60_000)

  it('passkeys: the orphan row joins the re-created kind, the other row is untouched', async () => {
    arrange()
    seedDb([
      {
        owner: 'auth',
        kind: 'passkeys',
        id: 'old-key',
        data: { mark: 'M-old' },
      },
      {
        owner: 'auth-webauthn',
        kind: 'passkeys',
        id: 'new-key',
        data: { mark: 'M-new' },
      },
    ])
    await runPass('boot-1')
    const after = stored()
    expect(after['auth-webauthn/passkeys/old-key']).toEqual({ mark: 'M-old' })
    expect(after['auth-webauthn/passkeys/new-key']).toEqual({ mark: 'M-new' })
    expect(kindKeys()).toEqual(['auth-webauthn/passkeys'])
  }, 60_000)

  it('an id clash keeps the target row, leaves the orphan row, and names it in the ledger', async () => {
    arrange()
    seedDb([
      { owner: 'auth', kind: 'passkeys', id: 'same', data: { mark: 'ORPHAN' } },
      {
        owner: 'auth',
        kind: 'passkeys',
        id: 'only-orphan',
        data: { mark: 'MOVES' },
      },
      {
        owner: 'auth-webauthn',
        kind: 'passkeys',
        id: 'same',
        data: { mark: 'TARGET' },
      },
    ])
    await runPass('boot-1')
    const after = stored()
    expect(after['auth-webauthn/passkeys/same']).toEqual({ mark: 'TARGET' })
    expect(after['auth-webauthn/passkeys/only-orphan']).toEqual({
      mark: 'MOVES',
    })
    expect(after['auth/passkeys/same']).toEqual({ mark: 'ORPHAN' })
    expect(String(ledgerNote()['clashes'])).toContain('auth/passkeys/same')
  }, 60_000)

  it('ambiguous or undeclared kinds are skipped with a reason, an unrelated owner is untouched', async () => {
    arrange()
    seedDb([
      { owner: 'auth', kind: 'shared', id: 'a', data: { mark: 'A' } },
      { owner: 'auth-oidc', kind: 'shared' },
      { owner: 'auth-webauthn', kind: 'shared' },
      { owner: 'auth', kind: 'nobody-declares', id: 'b', data: { mark: 'B' } },
      { owner: 'stranger', kind: 'passkeys', id: 'c', data: { mark: 'C' } },
    ])
    await runPass('boot-1')
    const after = stored()
    expect(after['auth/shared/a']).toEqual({ mark: 'A' })
    expect(after['auth/nobody-declares/b']).toEqual({ mark: 'B' })
    expect(after['stranger/passkeys/c']).toEqual({ mark: 'C' })
    const skipped = String(ledgerNote()['skipped'])
    expect(skipped).toContain('auth/shared')
    expect(skipped).toContain('auth/nobody-declares')
    // The step is recorded applied and never reruns: the skip is also a LOUD log line.
    const loud = h.lines.find((l) => l.level === 'warn' && l.message.includes('left work undone'))
    expect(JSON.stringify(loud?.extras?.meta)).toContain('auth/nobody-declares')
  }, 60_000)

  it('a group with ONE member and no declared kind: the kind itself is re-owned', async () => {
    arrange()
    installPackage('addon-pair', [{ id: 'only-member', group: 'lonely' }])
    seedDb([{ owner: 'lonely', kind: 'things', id: 't', data: { mark: 'T' } }])
    await runPass('boot-1')
    expect(stored()['only-member/things/t']).toEqual({ mark: 'T' })
  }, 60_000)

  it('without the installed addons directory the step FAILS (never recorded applied) and the next boot places the rows', async () => {
    arrange()
    seedDb([
      { owner: 'auth', kind: 'passkeys', id: 'p1', data: { mark: 'P' } },
      { owner: 'auth-webauthn', kind: 'passkeys' },
    ])

    await runPass('boot-1', null)

    const db = new Database(h.pathOf('settings'), { readonly: true })
    const row = db
      .prepare('SELECT status, error FROM _migrations WHERE id = ?')
      .get(RECORDS_GROUP_OWNER_REHOME_MIGRATION_ID) as { status: string; error: string }
    db.close()
    expect(row.status).toBe('failed')
    expect(row.error).toContain('addons directory is not available')
    expect(stored()['auth/passkeys/p1']).toEqual({ mark: 'P' })

    await runPass('boot-2')

    expect(stored()['auth-webauthn/passkeys/p1']).toEqual({ mark: 'P' })
    expect(ledgerNote()['moved']).toBeDefined()
  }, 60_000)

  it('a fresh node with no record kinds records the step applied without an addons directory', async () => {
    arrange()
    seedDb([])
    await runPass('boot-1', null)
    const db = new Database(h.pathOf('settings'), { readonly: true })
    const row = db
      .prepare('SELECT status FROM _migrations WHERE id = ?')
      .get(RECORDS_GROUP_OWNER_REHOME_MIGRATION_ID) as { status: string }
    db.close()
    expect(row.status).toBe('applied')
  }, 60_000)

  it('a second pass changes nothing', async () => {
    arrange()
    seedDb([
      {
        owner: 'auth',
        kind: 'oidc-provider',
        id: 'authentik',
        data: { mark: 'M' },
      },
      { owner: 'auth-oidc', kind: 'oidc-provider' },
    ])
    await runPass('boot-1')
    const first = stored()
    await runPass('boot-2')
    expect(stored()).toEqual(first)
  }, 60_000)
})
