/**
 * Three gaps found migrating real nodes on 2026-11-28: an agent with no settings
 * database, core-block sources that import the old scope, and storage-location
 * markers on mounts outside the data dir.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { migrateFromCamstack } from '../index.js'
import type { ProcessProbe } from '../probe.js'
import type { MigrateDeps } from '../run.js'
import { z } from 'zod'
import { MARKER, makeFixture, type Fixture } from './fixture.js'

const free: ProcessProbe = { holders: async () => ({ status: 'free' }) }
const deps: MigrateDeps = { probe: free, now: () => new Date('2026-11-28T10:00:00Z') }

function applyArgs(fx: { root: string; backup: string }, extra: Record<string, unknown> = {}) {
  return {
    stage: 'apply' as const,
    path: fx.root,
    nodeStopped: true,
    backupPath: fx.backup,
    confirm: true,
    reportPath: path.join(path.dirname(fx.root), 'report.json'),
    ...extra,
  }
}

function codes(result: unknown): string[] {
  if (typeof result !== 'object' || result === null || !('refusals' in result)) return []
  const list = result.refusals
  if (!Array.isArray(list)) return []
  return list.map((r) => (typeof r === 'object' && r !== null && 'code' in r ? String(r.code) : ''))
}

function put(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content)
}

describe('an agent with no settings database', () => {
  function agent() {
    const base = mkdtempSync(path.join(tmpdir(), 'mfc-agent-'))
    const root = path.join(base, 'data')
    put(path.join(root, '.camstack-seed-version'), 'abc')
    put(path.join(root, 'tls/camstack.crt'), 'pem')
    const backup = path.join(base, 'backup')
    put(path.join(backup, 'tls/camstack.crt'), 'pem')
    return { root, backup }
  }

  it('needs only a non-empty backup outside the root', async () => {
    const fx = agent()
    const out = await migrateFromCamstack(applyArgs(fx), deps)
    expect(codes(out)).not.toContain('backup-invalid')
    expect(out).toMatchObject({ status: 'applied' })
    expect(existsSync(path.join(fx.root, '.dominevo-seed-version'))).toBe(true)
  })

  it('still refuses an empty backup', async () => {
    const fx = agent()
    const empty = path.join(path.dirname(fx.root), 'empty')
    mkdirSync(empty)
    expect(codes(await migrateFromCamstack(applyArgs(fx, { backupPath: empty }), deps))).toContain(
      'backup-invalid',
    )
  })
})

const BlockShape = z.object({
  code: z.string(),
  files: z.record(z.string(), z.string()),
  marker: z.string(),
})

const OLD_BLOCK_CODE = [
  "import { defineBlock } from '@camstack/types'",
  'import type { Ctx } from "@camstack/sdk"',
  '// this block uses the @camstack/types package',
  "const lazy = () => import('@camstack/sdk')",
  "const cjs = require('@camstack/types')",
  "export { thing } from '@camstack/types'",
  "const note = 'install @camstack/types from npm'",
  'export default () => {}',
].join('\n')

function addRecordTables(file: string): DatabaseSync {
  const db = new DatabaseSync(file)
  db.exec(
    'CREATE TABLE records (rid INTEGER PRIMARY KEY, kind_id INTEGER NOT NULL, id TEXT NOT NULL, device_id INTEGER, at INTEGER, expires_at INTEGER, rev INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL, data BLOB NOT NULL, UNIQUE (kind_id, id))',
  )
  db.exec(
    'CREATE TABLE _record_kinds (kind_id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, kind TEXT NOT NULL, database TEXT NOT NULL, manifest_hash TEXT NOT NULL, declaration TEXT NOT NULL, state TEXT NOT NULL, orphaned_at INTEGER, adopted_at INTEGER, UNIQUE (owner, kind))',
  )
  const kind = db.prepare(
    "INSERT INTO _record_kinds (kind_id, owner, kind, database, manifest_hash, declaration, state) VALUES (?, ?, ?, 'settings', 'h', '{}', 'ready')",
  )
  kind.run(1, 'core-blocks', 'blocks')
  kind.run(2, 'storage-orchestrator', 'locations')
  return db
}

function insertRecord(db: DatabaseSync, kindId: number, id: string, body: unknown): void {
  db.prepare('INSERT INTO records (kind_id, id, updated_at, data) VALUES (?, ?, 1, jsonb(?))').run(
    kindId,
    id,
    JSON.stringify(body),
  )
}

function recordBody(file: string, kindId: number, id: string): Record<string, unknown> {
  const db = new DatabaseSync(file, { readOnly: true })
  const row = db
    .prepare('SELECT json(data) AS d FROM records WHERE kind_id = ? AND id = ?')
    .get(kindId, id)
  db.close()
  return JSON.parse(String(row?.['d']))
}

function rawData(file: string, kindId: number, id: string): string {
  const db = new DatabaseSync(file, { readOnly: true })
  const row = db
    .prepare('SELECT hex(data) AS h FROM records WHERE kind_id = ? AND id = ?')
    .get(kindId, id)
  db.close()
  return String(row?.['h'])
}

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name))
}

describe('core-block sources', () => {
  function withBlocks(): { fx: Fixture; pkg: string } {
    const fx = makeFixture()
    const db = addRecordTables(fx.db)
    insertRecord(db, 1, 'blk-1', {
      name: 'Doorbell',
      enabled: true,
      updatedAt: 5,
      block: {
        id: 'blk-1',
        marker: MARKER,
        code: OLD_BLOCK_CODE,
        entry: 'main.ts',
        files: { 'main.ts': OLD_BLOCK_CODE, 'lib/util.ts': "export { z } from '@camstack/types'" },
      },
    })
    insertRecord(db, 1, 'blk-2', {
      name: 'Clean',
      enabled: false,
      updatedAt: 6,
      block: { id: 'blk-2', code: 'export default () => {}' },
    })
    db.close()
    const pkg = path.join(fx.root, 'core-blocks', 'blk-1')
    put(path.join(pkg, 'src/main.ts'), OLD_BLOCK_CODE)
    put(
      path.join(pkg, 'dist/block.js'),
      "import { defineBlock } from '@camstack/types'\nexport default () => {}",
    )
    put(
      path.join(pkg, 'dist/index.js'),
      "import { BaseAddon } from '@camstack/types'\nexport default class A extends BaseAddon {}",
    )
    return { fx, pkg }
  }

  it('inventory lists the blocks apply would rewrite', async () => {
    const { fx } = withBlocks()
    const inv = JSON.stringify(
      await migrateFromCamstack({ stage: 'inventory', path: fx.root, nodeStopped: true }, deps),
    )
    expect(inv).toContain('"coreBlocks":[{"id":"blk-1","sources":3}]')
  })

  it('rewrites module specifiers in code and files, never prose, and leaves no stale package on disk', async () => {
    const { fx } = withBlocks()
    const before = rawData(fx.db, 1, 'blk-2')
    const out = await migrateFromCamstack(applyArgs(fx), deps)
    expect(out).toMatchObject({ status: 'applied' })
    const body = recordBody(
      path.join(fx.root, 'addons-data/sqlite-settings/dominevo.db'),
      1,
      'blk-1',
    )
    const block = BlockShape.parse(body['block'])
    const code = block.code
    expect(code).toContain("import { defineBlock } from '@dominevo/types'")
    expect(code).toContain('import type { Ctx } from "@dominevo/sdk"')
    expect(code).toContain("import('@dominevo/sdk')")
    expect(code).toContain("require('@dominevo/types')")
    expect(code).toContain("export { thing } from '@dominevo/types'")
    expect(code).toContain('// this block uses the @camstack/types package')
    expect(code).toContain("'install @camstack/types from npm'")
    const files = block.files
    expect(files['main.ts']).toBe(code)
    expect(files['lib/util.ts']).toBe("export { z } from '@dominevo/types'")
    expect(block.marker).toBe(MARKER)
    expect(body['updatedAt']).toBe(5)
    const untouched = recordBody(
      path.join(fx.root, 'addons-data/sqlite-settings/dominevo.db'),
      1,
      'blk-2',
    )
    expect(untouched).toMatchObject({ name: 'Clean', updatedAt: 6 })
    expect(rawData(path.join(fx.root, 'addons-data/sqlite-settings/dominevo.db'), 1, 'blk-2')).toBe(
      before,
    )
    for (const file of filesUnder(path.join(fx.root, 'core-blocks'))) {
      expect(readFileSync(file, 'utf8'), file).not.toContain('@camstack/')
    }
  })

  it('names a block row it cannot read, and leaves it as it is', async () => {
    const { fx } = withBlocks()
    const db = new DatabaseSync(fx.db)
    insertRecord(db, 1, 'blk-bad', { name: 'Broken', block: 'not-an-object' })
    db.close()
    const before = rawData(fx.db, 1, 'blk-bad')
    const inv = JSON.stringify(
      await migrateFromCamstack({ stage: 'inventory', path: fx.root, nodeStopped: true }, deps),
    )
    expect(inv).toContain('blk-bad')
    await migrateFromCamstack(applyArgs(fx), deps)
    const report = JSON.parse(readFileSync(path.join(path.dirname(fx.root), 'report.json'), 'utf8'))
    expect(report.notices.coreBlocks.unreadable[0].id).toBe('blk-bad')
    expect(
      rawData(path.join(fx.root, 'addons-data/sqlite-settings/dominevo.db'), 1, 'blk-bad'),
    ).toBe(before)
  })

  it('leaves a package with no row alone and reports it; a migrated node with a regenerated package is a no-op', async () => {
    const { fx } = withBlocks()
    const orphan = path.join(fx.root, 'core-blocks', 'no-row')
    put(path.join(orphan, 'dist/block.js'), "import { x } from '@camstack/types'")
    await migrateFromCamstack(applyArgs(fx), deps)
    expect(existsSync(path.join(orphan, 'dist/block.js'))).toBe(true)
    const report = JSON.parse(readFileSync(path.join(path.dirname(fx.root), 'report.json'), 'utf8'))
    expect(report.notices.coreBlocks.packagesWithoutRow).toEqual([orphan])
    // The node regenerated blk-1 on the new scope; a comment still says the old product name.
    const regenerated = path.join(fx.root, 'core-blocks', 'blk-1', 'dist/block.js')
    put(regenerated, "// formerly the camstack block\nimport { x } from '@dominevo/types'")
    rmSync(orphan, { recursive: true })
    expect(await migrateFromCamstack(applyArgs(fx), deps)).toMatchObject({
      status: 'nothing-to-do',
    })
    expect(existsSync(regenerated)).toBe(true)
  })

  it('a second run has nothing to do', async () => {
    const { fx } = withBlocks()
    await migrateFromCamstack(applyArgs(fx), deps)
    const again = await migrateFromCamstack(applyArgs(fx), deps)
    expect(again).toMatchObject({ status: 'nothing-to-do' })
  })
})

describe('storage-location markers outside the data dir', () => {
  function withRoots(): {
    fx: Fixture
    mounted: string
    present: string
    bare: string
    gone: string
  } {
    const fx = makeFixture()
    const base = path.dirname(fx.root)
    const mounted = path.join(base, 'mnt-rec1')
    const present = path.join(base, 'mnt-rec3')
    const bare = path.join(base, 'mnt-rec4')
    const gone = path.join(base, 'mnt-missing-rec2')
    put(path.join(mounted, '.camstack-location'), '{"locationId":"a","volumeId":"v1"}')
    put(path.join(present, '.camstack-location'), '{"locationId":"c","volumeId":"old"}')
    put(path.join(present, '.dominevo-location'), '{"locationId":"c","volumeId":"new"}')
    mkdirSync(bare)
    const db = addRecordTables(fx.db)
    for (const [id, basePath] of [
      ['loc-a', mounted],
      ['loc-b', gone],
      ['loc-c', present],
      ['loc-d', bare],
    ]) {
      insertRecord(db, 2, id as string, {
        type: 'recordings',
        displayName: id,
        providerId: 'filesystem',
        config: { basePath },
        isSystem: false,
        createdAt: 1,
        updatedAt: 1,
      })
    }
    db.close()
    return { fx, mounted, present, bare, gone }
  }

  it('copies the old marker to the new name, keeps the old, never overwrites, and reports an unreachable root', async () => {
    const { fx, mounted, present, bare, gone } = withRoots()
    const out = await migrateFromCamstack(applyArgs(fx), deps)
    expect(out).toMatchObject({ status: 'applied' })
    expect(readFileSync(path.join(mounted, '.dominevo-location'), 'utf8')).toBe(
      '{"locationId":"a","volumeId":"v1"}',
    )
    expect(existsSync(path.join(mounted, '.camstack-location'))).toBe(true)
    expect(readFileSync(path.join(present, '.dominevo-location'), 'utf8')).toBe(
      '{"locationId":"c","volumeId":"new"}',
    )
    expect(existsSync(path.join(bare, '.dominevo-location'))).toBe(false)
    const report = readFileSync(path.join(path.dirname(fx.root), 'report.json'), 'utf8')
    expect(report).toContain(gone)
    expect(JSON.parse(report).notices.storageRoots.unreachable[0].path).toBe(gone)
  })

  it('a root nested inside the data dir gets its marker copied, and a second run is a no-op', async () => {
    const fx = makeFixture()
    const nested = path.join(fx.root, 'storage', 'x')
    put(path.join(nested, '.camstack-location'), '{"locationId":"n","volumeId":"vn"}')
    const db = addRecordTables(fx.db)
    insertRecord(db, 2, 'loc-n', {
      type: 'recordings',
      displayName: 'n',
      providerId: 'filesystem',
      config: { basePath: nested },
      isSystem: false,
      createdAt: 1,
      updatedAt: 1,
    })
    db.close()
    await migrateFromCamstack(applyArgs(fx), deps)
    expect(readFileSync(path.join(nested, '.dominevo-location'), 'utf8')).toBe(
      '{"locationId":"n","volumeId":"vn"}',
    )
    expect(existsSync(path.join(nested, '.camstack-location'))).toBe(true)
    expect(await migrateFromCamstack(applyArgs(fx), deps)).toMatchObject({
      status: 'nothing-to-do',
    })
  })

  it('inventory names the roots and the unreachable one', async () => {
    const { fx, mounted, gone } = withRoots()
    const inv = JSON.stringify(
      await migrateFromCamstack({ stage: 'inventory', path: fx.root, nodeStopped: true }, deps),
    )
    expect(inv).toContain(mounted)
    expect(inv).toContain(gone)
  })

  it('a second run has nothing to do even with an unreachable root, and the checklist names the marker', async () => {
    const { fx } = withRoots()
    await migrateFromCamstack(applyArgs(fx), deps)
    expect(await migrateFromCamstack(applyArgs(fx), deps)).toMatchObject({
      status: 'nothing-to-do',
    })
    const list = JSON.stringify(await migrateFromCamstack({ stage: 'checklist' }, deps))
    expect(list).toContain('.dominevo-location')
  })
})

/**
 * Found on 2026-11-30: apply renames an addon copy and its package.json, but
 * its compiled dist keeps the old imports. An agent reinstalled the addons it
 * runs and kept six others broken, and a rerun answered nothing-to-do.
 */
describe('addon copies whose dist still imports the old scope', () => {
  function node() {
    const base = mkdtempSync(path.join(tmpdir(), 'mfc-addons-'))
    const root = path.join(base, 'data')
    put(path.join(root, '.camstack-seed-version'), 'abc')
    put(
      path.join(root, 'addons/@camstack/addon-stale/package.json'),
      '{"name":"@camstack/addon-stale"}',
    )
    put(
      path.join(root, 'addons/@camstack/addon-stale/dist/chunks/a.mjs'),
      'import { x } from "@camstack/types"\nexport { x }\n',
    )
    put(
      path.join(root, 'addons/@camstack/addon-clean/package.json'),
      '{"name":"@camstack/addon-clean"}',
    )
    put(path.join(root, 'addons/@camstack/addon-clean/dist/index.js'), 'export {}\n')
    // A rollback copy and a dependency are not what the node loads.
    put(
      path.join(root, 'addons/.backups/@camstack/addon-clean/t/dist/index.js'),
      'require("@camstack/types")',
    )
    put(
      path.join(root, 'addons/@camstack/addon-clean/node_modules/dep/index.js'),
      'require("@camstack/types")',
    )
    const backup = path.join(base, 'backup')
    put(path.join(backup, 'addons/manifest.json'), '{}')
    return { root, backup }
  }
  const List = z.object({ addonsToRedeploy: z.array(z.string()) })
  const Report = z.object({ report: z.object({ notices: List }) })

  it('inventory names them by their new id', async () => {
    const fx = node()
    const out = await migrateFromCamstack(
      { stage: 'inventory', path: fx.root, nodeStopped: true },
      deps,
    )
    expect(List.parse(out).addonsToRedeploy).toEqual(['@dominevo/addon-stale'])
  })

  it('apply reports them, and a rerun keeps naming them until the copy is replaced', async () => {
    const fx = node()
    const first = await migrateFromCamstack(applyArgs(fx), deps)
    expect(first).toMatchObject({ status: 'applied' })
    expect(Report.parse(first).report.notices.addonsToRedeploy).toEqual(['@dominevo/addon-stale'])

    const again = await migrateFromCamstack(applyArgs(fx), deps)
    expect(again).toMatchObject({ status: 'nothing-to-do' })
    expect(List.parse(again).addonsToRedeploy).toEqual(['@dominevo/addon-stale'])

    // The reinstall: a dist built against the new scope.
    put(
      path.join(fx.root, 'addons/@dominevo/addon-stale/dist/chunks/a.mjs'),
      'import { x } from "@dominevo/types"\nexport { x }\n',
    )
    const clean = await migrateFromCamstack(applyArgs(fx), deps)
    expect(clean).toMatchObject({ status: 'nothing-to-do' })
    expect(List.parse(clean).addonsToRedeploy).toEqual([])
  })
})

describe('the checklist names the host-level steps done by hand on real nodes', () => {
  it('backup jobs, host bind paths, the desktop app and the report list of addons', async () => {
    const out = JSON.stringify(await migrateFromCamstack({ stage: 'checklist' }, deps))
    for (const needle of [
      'backup job',
      '/opt/camstack',
      'addons-data/sqlite-settings',
      'desktop app',
      'addonsToRedeploy',
      '~/.camstack',
    ]) {
      expect(out).toContain(needle)
    }
  })
})
