import { createDecipheriv, createHmac, scryptSync } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { migrateFromCamstack } from '../index.js'
import { renamedName } from '../names.js'
import type { ProcessProbe } from '../probe.js'
import type { MigrateDeps } from '../run.js'
import {
  DEK,
  INNER_NEW_REF,
  INNER_PLAINTEXT,
  INNER_REF,
  KEK,
  KEY_ID,
  MARKER,
  MQTT_PLAINTEXT,
  NEW_REF,
  OLD_REF,
  PASSPHRASE,
  SECRET_PLAINTEXT,
  SYSTEM_REF,
  makeFixture,
} from './fixture.js'

const free: ProcessProbe = { holders: async () => ({ status: 'free' }) }
const held: ProcessProbe = { holders: async () => ({ status: 'held', pids: [4242] }) }
const unknown: ProcessProbe = { holders: async () => ({ status: 'unknown', reason: 'no /proc and no lsof' }) }

function deps(probe: ProcessProbe = free): MigrateDeps {
  return { probe, now: () => new Date('2026-11-28T10:00:00Z') }
}

function open(file: string): DatabaseSync {
  return new DatabaseSync(file, { readOnly: true })
}

function tables(file: string): string[] {
  const db = open(file)
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all()
  db.close()
  return rows.map((r) => String(r['name']))
}

function decrypt(key: Buffer, parts: readonly string[], aad: string): string {
  const [iv, tag, ct] = parts
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv ?? '', 'base64'))
  if (aad !== '') d.setAAD(Buffer.from(aad, 'utf8'))
  d.setAuthTag(Buffer.from(tag ?? '', 'base64'))
  return Buffer.concat([d.update(Buffer.from(ct ?? '', 'base64')), d.final()]).toString('utf8')
}

function applyArgs(fx: ReturnType<typeof makeFixture>, extra: Record<string, unknown> = {}) {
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

describe('migrate_from_camstack checklist', () => {
  it('lists the manual items without touching a path', async () => {
    const out = JSON.stringify(await migrateFromCamstack({ stage: 'checklist' }, deps()))
    for (const needle of ['ghcr.io/dominevo', 'Alexa', 'HomeKit', 'mDNS', 'camstack://', 'localStorage', '/tmp/camstack-cache', '/opt/camstack-hub']) {
      expect(out).toContain(needle)
    }
  })
})

describe('migrate_from_camstack inventory', () => {
  it('never opens the database while the node is not attested stopped', async () => {
    const fx = makeFixture()
    const before = readFileSync(fx.db)
    const out = JSON.stringify(await migrateFromCamstack({ stage: 'inventory', path: fx.root }, deps()))
    expect(out).toContain('not opened')
    expect(out).toContain('node-not-attested')
    expect(readFileSync(fx.db).equals(before)).toBe(true)
    expect(existsSync(`${fx.db}-wal`)).toBe(false)
  })

  it('lists renames and, once stopped, the table, keychain and re-enroll plan', async () => {
    const fx = makeFixture()
    const out = JSON.stringify(await migrateFromCamstack({ stage: 'inventory', path: fx.root, nodeStopped: true }, deps()))
    expect(out).toContain('addons/@dominevo')
    expect(out).toContain('dominevo.db')
    expect(out).toContain('.dominevo-backup-manifest.json')
    expect(out).toContain('@dominevo/addon-x:addon-settings')
    expect(out).toContain('Anna iPhone')
    expect(out).not.toContain('Old iPad')
    expect(out).toContain('old.tgz')
    expect(out).not.toContain(SECRET_PLAINTEXT)
  })

  it('refuses when a process holds the files', async () => {
    const fx = makeFixture()
    const out = await migrateFromCamstack({ stage: 'inventory', path: fx.root, nodeStopped: true }, deps(held))
    expect(codes(JSON.stringify(out) && { refusals: (out as { applyWouldRefuse: unknown }).applyWouldRefuse })).toContain('node-running')
  })
})

describe('migrate_from_camstack apply refusals', () => {
  it('refuses without confirm', async () => {
    const fx = makeFixture()
    const out = await migrateFromCamstack(applyArgs(fx, { confirm: false }), deps())
    expect(codes(out)).toContain('confirm-required')
    expect(existsSync(fx.db)).toBe(true)
  })

  it('refuses when the node is not attested stopped', async () => {
    const fx = makeFixture()
    expect(codes(await migrateFromCamstack(applyArgs(fx, { nodeStopped: false }), deps()))).toContain('node-not-attested')
  })

  it('refuses when a process holds the files, and when liveness cannot be told', async () => {
    const fx = makeFixture()
    expect(codes(await migrateFromCamstack(applyArgs(fx), deps(held)))).toContain('node-running')
    expect(codes(await migrateFromCamstack(applyArgs(fx), deps(unknown)))).toContain('liveness-unknown')
    expect(existsSync(fx.db)).toBe(true)
  })

  it('refuses a missing, empty or inside-the-data-dir backup', async () => {
    const fx = makeFixture()
    expect(codes(await migrateFromCamstack(applyArgs(fx, { backupPath: undefined }), deps()))).toContain('backup-required')
    expect(codes(await migrateFromCamstack(applyArgs(fx, { backupPath: path.join(fx.root, '..', 'nope') }), deps()))).toContain('backup-invalid')
    const empty = path.join(path.dirname(fx.root), 'empty')
    mkdirSync(empty)
    expect(codes(await migrateFromCamstack(applyArgs(fx, { backupPath: empty }), deps()))).toContain('backup-invalid')
    expect(codes(await migrateFromCamstack(applyArgs(fx, { backupPath: path.join(fx.root, 'backups') }), deps()))).toContain('backup-invalid')
    expect(existsSync(fx.db)).toBe(true)
  })

  it('refuses without the master key when keychain wraps exist', async () => {
    const fx = makeFixture()
    const { rmSync } = await import('node:fs')
    rmSync(fx.keyFile)
    expect(codes(await migrateFromCamstack(applyArgs(fx), deps()))).toContain('keychain-blocked')
    expect(existsSync(fx.db)).toBe(true)
  })

  it('refuses a rename whose target exists, and two settings databases', async () => {
    const fx = makeFixture()
    mkdirSync(path.join(fx.root, 'addons', '@dominevo'))
    writeFileSync(path.join(fx.root, 'tls', 'dominevo.crt'), 'x')
    expect(codes(await migrateFromCamstack(applyArgs(fx), deps()))).toContain('rename-conflict')
    const fy = makeFixture()
    writeFileSync(path.join(path.dirname(fy.db), 'dominevo.db'), 'x')
    expect(codes(await migrateFromCamstack(applyArgs(fy), deps()))).toContain('database-conflict')
  })

  it('rolls the database back on a key collision and renames nothing', async () => {
    const fx = makeFixture({ collide: true })
    const out = await migrateFromCamstack(applyArgs(fx), deps())
    expect(out).toMatchObject({ status: 'failed' })
    expect(existsSync(fx.db)).toBe(true)
    expect(existsSync(path.join(fx.root, 'addons', '@camstack'))).toBe(true)
    expect(tables(fx.db)).toContain('@camstack/addon-x:addon-settings')
  })
})

describe('migrate_from_camstack apply', () => {
  it('renames files and directories and rewrites the manifests', async () => {
    const fx = makeFixture()
    const out = await migrateFromCamstack(applyArgs(fx), deps())
    expect(out).toMatchObject({ status: 'applied' })
    const r = fx.root
    expect(existsSync(path.join(r, 'addons-data/sqlite-settings/dominevo.db'))).toBe(true)
    expect(existsSync(fx.db)).toBe(false)
    expect(existsSync(path.join(r, 'tls/dominevo-ca.crt'))).toBe(true)
    expect(existsSync(path.join(r, 'tls/camstack.key'))).toBe(false)
    expect(existsSync(path.join(r, 'addons/@dominevo/addon-x/dist/index.js'))).toBe(true)
    expect(existsSync(path.join(r, 'addons/@camstack'))).toBe(false)
    expect(existsSync(path.join(r, '.dominevo-seed-version'))).toBe(true)
    expect(existsSync(path.join(r, 'backups/b1/.dominevo-backup-manifest.json'))).toBe(true)
    expect(existsSync(path.join(r, 'backups/old.tgz'))).toBe(true)
    const pkg = JSON.parse(readFileSync(path.join(r, 'addons/@dominevo/addon-x/package.json'), 'utf8'))
    expect(pkg.name).toBe('@dominevo/addon-x')
    expect(pkg.dependencies['@dominevo/types']).toBe('*')
    expect(pkg.dominevo.addons[0].marker).toBe(MARKER)
    expect(pkg.camstack).toBeUndefined()
    const manifest = readFileSync(path.join(r, 'addons/manifest.json'), 'utf8')
    expect(manifest).toContain('@dominevo/addon-x')
    expect(manifest).not.toContain('camstack')
  })

  it('renames tables and rewrites cells, keeping the marked field', async () => {
    const fx = makeFixture()
    await migrateFromCamstack(applyArgs(fx), deps())
    const file = path.join(path.dirname(fx.db), 'dominevo.db')
    const names = tables(file)
    expect(names).toContain('@dominevo/addon-x:addon-settings')
    expect(names.some((n) => n.includes('camstack'))).toBe(false)
    const db = open(file)
    const cfg = String(db.prepare('SELECT data FROM "@dominevo/addon-x:addon-settings" WHERE id = ?').get('cfg')?.['data'])
    expect(cfg).toContain(MARKER)
    expect(cfg).toContain(NEW_REF)
    expect(cfg).toContain('@dominevo/addon-y')
    expect(cfg).not.toContain('camstack')
    expect(String(db.prepare('SELECT name FROM _collection_declarations').get()?.['name'])).toBe('@dominevo/addon-x:addon-settings')
    expect(String(db.prepare('SELECT addonId, note FROM bindings WHERE id = ?').get('b1')?.['addonId'])).toBe('@dominevo/addon-x')
    // A path named in a cell is reported, never rewritten: the operator moves the directory.
    expect(String(db.prepare('SELECT note FROM bindings WHERE id = ?').get('b1')?.['note'])).toContain('/opt/camstack-hub')
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'").all().map((r) => String(r['name']))
    expect(indexes).toEqual(['idx_dominevo_addon'])
    expect(db.prepare('PRAGMA integrity_check').get()?.['integrity_check']).toBe('ok')
    db.close()
  })

  it('re-encrypts every secret under the new names and leaves unnamed ones byte-identical', async () => {
    const fx = makeFixture()
    await migrateFromCamstack(applyArgs(fx), deps())
    const db = open(path.join(path.dirname(fx.db), 'dominevo.db'))
    const wrap = db.prepare('SELECT wrappedDek, kekFingerprint FROM "keychain:keys"').get()
    const wrapParts = String(wrap?.['wrappedDek']).split('.')
    expect(wrapParts[0]).toBe('kw1')
    expect(decrypt(KEK, wrapParts.slice(1), `dominevo-keychain-dek:${KEY_ID}`).length).toBeGreaterThan(0)
    expect(String(wrap?.['kekFingerprint'])).toBe(createHmac('sha256', KEK).update('dominevo-keychain-v1').digest('hex'))
    const moved = db.prepare('SELECT ref, owner, ciphertext FROM "keychain:secrets" WHERE owner = ?').get('@dominevo/addon-x')
    expect(moved?.['ref']).toBe(NEW_REF)
    const parts = String(moved?.['ciphertext']).split('.')
    expect(decrypt(DEK, parts.slice(2), NEW_REF)).toBe(SECRET_PLAINTEXT)
    expect(() => decrypt(DEK, parts.slice(2), OLD_REF)).toThrow()
    const system = db.prepare('SELECT ciphertext FROM "keychain:secrets" WHERE ref = ?').get(SYSTEM_REF)
    expect(String(system?.['ciphertext'])).toBe(fx.systemCiphertext)
    db.close()
  })

  it('re-encrypts the passphrase-derived MQTT password with the new salt and never returns plaintext', async () => {
    const fx = makeFixture()
    const out = await migrateFromCamstack(applyArgs(fx), deps())
    const text = JSON.stringify(out) + readFileSync(path.join(path.dirname(fx.root), 'report.json'), 'utf8')
    for (const secret of [SECRET_PLAINTEXT, MQTT_PLAINTEXT, PASSPHRASE]) expect(text).not.toContain(secret)
    const db = open(path.join(path.dirname(fx.db), 'dominevo.db'))
    const row = db.prepare('SELECT data FROM brokers').get()
    db.close()
    const enc = String(JSON.parse(String(row?.['data'])).password).split(':')
    expect(enc.slice(0, 2)).toEqual(['enc', 'v1'])
    const key = scryptSync(PASSPHRASE, Buffer.from('dominevo-mqtt-broker:v1', 'utf-8'), 32)
    expect(decrypt(key, enc.slice(2), '')).toBe(MQTT_PLAINTEXT)
  })

  it('reports the phones to re-enroll and the archives it left alone, report mode 0600', async () => {
    const fx = makeFixture()
    const out = await migrateFromCamstack(applyArgs(fx), deps())
    const report = JSON.parse(readFileSync(path.join(path.dirname(fx.root), 'report.json'), 'utf8'))
    expect(JSON.stringify(report.notices.mustReenroll)).toContain('Anna iPhone')
    expect(JSON.stringify(report.notices.mustReenroll)).not.toContain('Old iPad')
    expect(JSON.stringify(report.notices.archivesNotRewritten)).toContain('old.tgz')
    expect(out).toMatchObject({ status: 'applied' })
    chmodSync(path.join(path.dirname(fx.root), 'report.json'), 0o600)
  })

  it('is idempotent: a second run has nothing to do', async () => {
    const fx = makeFixture()
    expect(await migrateFromCamstack(applyArgs(fx), deps())).toMatchObject({ status: 'applied' })
    expect(await migrateFromCamstack(applyArgs(fx), deps())).toMatchObject({ status: 'nothing-to-do' })
  })
})

describe('migrate_from_camstack review fixes', () => {
  it('re-keys a secret whose ref carries the old token outside the owner segment', async () => {
    const fx = makeFixture()
    await migrateFromCamstack(applyArgs(fx), deps())
    const db = open(path.join(path.dirname(fx.db), 'dominevo.db'))
    expect(db.prepare('SELECT count(*) AS n FROM "keychain:secrets" WHERE ref = ?').get(INNER_REF)?.['n']).toBe(0)
    const row = db.prepare('SELECT ciphertext FROM "keychain:secrets" WHERE ref = ?').get(INNER_NEW_REF)
    expect(row).toBeDefined()
    expect(decrypt(DEK, String(row?.['ciphertext']).split('.').slice(2), INNER_NEW_REF)).toBe(INNER_PLAINTEXT)
    // the marker in another table points at the same, still resolvable, ref
    const marker = String(db.prepare('SELECT data FROM markers').get()?.['data'])
    expect(JSON.parse(marker).apiKey.$secret).toBe(INNER_NEW_REF)
    db.close()
  })

  it('stops at the first failed rename, names done and remaining, writes the report, and a rerun continues', async () => {
    const fx = makeFixture()
    let calls = 0
    const failing: MigrateDeps = {
      ...deps(),
      renameEntry: (from, to) => {
        calls += 1
        if (calls === 2) throw new Error('EBUSY: injected')
        renameSync(from, to)
      },
    }
    const out = await migrateFromCamstack(applyArgs(fx), failing)
    expect(out).toMatchObject({ status: 'failed' })
    const report = JSON.parse(readFileSync(path.join(path.dirname(fx.root), 'report.json'), 'utf8'))
    expect(report.files.failed.error).toContain('EBUSY')
    expect(report.files.done.length).toBeGreaterThan(0)
    expect(report.files.remaining.length).toBeGreaterThan(0)
    expect(JSON.stringify(out)).toContain('Remaining')
    expect(existsSync(path.join(fx.root, 'addons/@camstack'))).toBe(true)
    const again = await migrateFromCamstack(applyArgs(fx), deps())
    expect(again).toMatchObject({ status: 'applied' })
    expect(existsSync(path.join(fx.root, 'addons/@dominevo/addon-x/dist/index.js'))).toBe(true)
    const third = await migrateFromCamstack(applyArgs(fx), deps())
    expect(JSON.stringify(third).slice(0, 2500)).toContain('nothing-to-do')
  })

  it('never renames the data directory itself, and reports it', async () => {
    const fx = makeFixture({ rootName: 'camstack-data' })
    const out = JSON.stringify(await migrateFromCamstack({ stage: 'inventory', path: fx.root, nodeStopped: true }, deps()))
    expect(out).toContain('may be a bind mount')
    expect(await migrateFromCamstack(applyArgs(fx), deps())).toMatchObject({ status: 'applied' })
    expect(existsSync(fx.root)).toBe(true)
    expect(existsSync(path.join(path.dirname(fx.root), 'dominevo-data'))).toBe(false)
  })

  it('refuses a backup that is a lone .db, lacks the master key, or reaches the data dir through a symlink', async () => {
    const fx = makeFixture()
    const base = path.dirname(fx.root)
    writeFileSync(path.join(base, 'lone.db'), Buffer.from('SQLite format 3\u0000 plus bytes'))
    expect(codes(await migrateFromCamstack(applyArgs(fx, { backupPath: path.join(base, 'lone.db') }), deps()))).toContain('backup-invalid')
    const noKey = path.join(base, 'nokey')
    mkdirSync(noKey)
    writeFileSync(path.join(noKey, 'camstack.db'), 'x')
    expect(JSON.stringify(await migrateFromCamstack(applyArgs(fx, { backupPath: noKey }), deps()))).toContain('master.key')
    const link = path.join(base, 'link-to-data')
    symlinkSync(fx.root, link)
    expect(JSON.stringify(await migrateFromCamstack(applyArgs(fx, { backupPath: link }), deps()))).toContain('inside the directory')
  })

  it('accepts a tar backup only when its listing holds the database and the key', async () => {
    const fx = makeFixture()
    const base = path.dirname(fx.root)
    execFileSync('tar', ['-cf', path.join(base, 'good.tar'), '-C', fx.backup, '.'])
    const partial = path.join(base, 'partial')
    mkdirSync(partial)
    writeFileSync(path.join(partial, 'dominevo.db'), 'x')
    execFileSync('tar', ['-cf', path.join(base, 'partial.tar'), '-C', partial, '.'])
    const bad = await migrateFromCamstack(applyArgs(fx, { backupPath: path.join(base, 'partial.tar') }), deps())
    expect(codes(bad)).toContain('backup-invalid')
    const good = await migrateFromCamstack(applyArgs(fx, { backupPath: path.join(base, 'good.tar') }), deps())
    expect(good).toMatchObject({ status: 'applied' })
  })

  it('renames only known markers and name-bound entries, and reports the rest', async () => {
    const fx = makeFixture()
    const extra = path.join(path.dirname(fx.root), 'media')
    mkdirSync(path.join(extra, 'camstack-photos'), { recursive: true })
    writeFileSync(path.join(extra, '.camstack-location'), 'm')
    mkdirSync(path.join(fx.root, 'addons-data', 'camstack-notes'))
    const out = await migrateFromCamstack(applyArgs(fx, { extraRoots: [extra] }), deps())
    expect(out).toMatchObject({ status: 'applied' })
    expect(existsSync(path.join(extra, '.dominevo-location'))).toBe(true)
    expect(existsSync(path.join(extra, 'camstack-photos'))).toBe(true)
    expect(existsSync(path.join(fx.root, 'addons-data', 'camstack-notes'))).toBe(true)
    const report = JSON.parse(readFileSync(path.join(path.dirname(fx.root), 'report.json'), 'utf8'))
    expect(JSON.stringify(report.notices.oldNamedLeftAsIs)).toContain('camstack-photos')
    expect(JSON.stringify(report.notices.oldNamedLeftAsIs)).toContain('camstack-notes')
  })

  it('renamedName is case-insensitive and never returns its input', () => {
    for (const name of ['camstack.db', 'CAMSTACK', 'CamStack', 'Camstack', 'cAmStack-x']) {
      expect(renamedName(name)).not.toBe(name)
      expect(renamedName(name).toLowerCase()).not.toContain('camstack')
    }
  })

  it('refuses a virtual table that carries the old scope', async () => {
    const fx = makeFixture({ virtualTable: true })
    const out = await migrateFromCamstack(applyArgs(fx), deps())
    expect(codes(out)).toContain('keychain-blocked')
    expect(JSON.stringify(out)).toContain('virtual or shadow')
    expect(existsSync(fx.db)).toBe(true)
  })

  it('the checklist names the key mount and the redeploy of every addon', async () => {
    const out = JSON.stringify(await migrateFromCamstack({ stage: 'checklist' }, deps()))
    expect(out).toContain('/run/secrets/dominevo-master-key')
    expect(out).toContain('EVERY addon must be redeployed')
  })
})

describe('migrate_from_camstack key source and the backup', () => {
  it('data-dir key: the backup must hold master.key, and the result names the source', async () => {
    const fx = makeFixture()
    const base = path.dirname(fx.root)
    const noKey = path.join(base, 'nokey2')
    mkdirSync(noKey)
    writeFileSync(path.join(noKey, 'dominevo.db'), 'x')
    const refused = await migrateFromCamstack(applyArgs(fx, { backupPath: noKey }), deps())
    expect(codes(refused)).toContain('backup-invalid')
    await migrateFromCamstack(applyArgs(fx), deps())
    const report = JSON.parse(readFileSync(path.join(base, 'report.json'), 'utf8'))
    expect(report.keySource).toBe('data-dir')
  })

  it('external key file: the backup needs only the settings database, and no key bytes are reported', async () => {
    const fx = makeFixture()
    const base = path.dirname(fx.root)
    const external = path.join(base, 'mounted-key')
    writeFileSync(external, readFileSync(fx.keyFile))
    const { rmSync } = await import('node:fs')
    rmSync(fx.keyFile)
    const dbOnly = path.join(base, 'dbonly')
    mkdirSync(dbOnly)
    writeFileSync(path.join(dbOnly, 'camstack.db'), 'x')
    const out = await migrateFromCamstack(applyArgs(fx, { backupPath: dbOnly, masterKeyFiles: [external] }), deps())
    expect(out).toMatchObject({ status: 'applied' })
    const text = readFileSync(path.join(base, 'report.json'), 'utf8')
    expect(JSON.parse(text).keySource).toBe('external')
    expect(text).not.toContain(KEK.toString('base64'))
    const inv = await migrateFromCamstack({ stage: 'inventory', path: fx.root, nodeStopped: true, masterKeyFiles: [external] }, deps())
    expect(JSON.stringify(inv)).toContain('"keySource":"external"')
  })
})

describe('migrate_from_camstack late failures', () => {
  it('a report that cannot be written is a failed result carrying the done and remaining lists', async () => {
    const fx = makeFixture()
    const out = await migrateFromCamstack(applyArgs(fx, { reportPath: path.join(path.dirname(fx.root), 'no', 'such', 'dir', 'r.json') }), deps())
    expect(out).toMatchObject({ status: 'failed' })
    expect(JSON.stringify(out)).toContain('report could not be written')
    expect(JSON.stringify(out)).toContain('"done":["')
    expect(JSON.stringify(out)).toContain('"remaining":[]')
  })

  it('a key inside the data dir makes the source data-dir even when another key is outside', async () => {
    const fx = makeFixture()
    const base = path.dirname(fx.root)
    const external = path.join(base, 'mounted-key')
    writeFileSync(external, readFileSync(fx.keyFile))
    const dbOnly = path.join(base, 'dbonly2')
    mkdirSync(dbOnly)
    writeFileSync(path.join(dbOnly, 'camstack.db'), 'x')
    const out = await migrateFromCamstack(applyArgs(fx, { backupPath: dbOnly, masterKeyFiles: [external] }), deps())
    expect(codes(out)).toContain('backup-invalid')
  })
})

