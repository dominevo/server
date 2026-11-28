/**
 * A data directory as the OLD build left it, built with node:crypto and the
 * literal old strings, NOT with the tool's own crypto module, so a spec that
 * reads the result back proves the tool against the format and not against
 * itself. Column lists are the declared ones from `keychain-store.ts` and
 * `device-credential-manager.ts`.
 */
import { createCipheriv, createHmac, randomBytes, scryptSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const KEK = randomBytes(32)
export const DEK = randomBytes(32)
export const KEY_ID = 'abcd1234abcd1234'
export const PASSPHRASE = 'correct horse battery staple'
export const SECRET_PLAINTEXT = 'hunter2-plaintext-DO-NOT-LEAK'
export const SYSTEM_SECRET_PLAINTEXT = 'system-plaintext-DO-NOT-LEAK'
export const MQTT_PLAINTEXT = 'mqtt-plaintext-DO-NOT-LEAK'
export const MARKER = 'MARKED-FIELD-9f31'

export const OLD_REF = 'secret://%40camstack%2Faddon-x/global/token'
export const NEW_REF = 'secret://%40dominevo%2Faddon-x/global/token'
export const SYSTEM_REF = 'secret://system/global/jwtKey'
/** The old owner token sits in the SCOPE segment, not at the start of the ref. */
export const INNER_REF = 'secret://system/addon%3A%40camstack%2Fy/apiKey'
export const INNER_NEW_REF = 'secret://system/addon%3A%40dominevo%2Fy/apiKey'
export const INNER_PLAINTEXT = 'inner-plaintext-DO-NOT-LEAK'

function gcm(key: Buffer, plain: Buffer, aad: string): [string, string, string] {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  if (aad !== '') cipher.setAAD(Buffer.from(aad, 'utf8'))
  const ct = Buffer.concat([cipher.update(plain), cipher.final()])
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), ct.toString('base64')]
}

export function oldFingerprint(): string {
  return createHmac('sha256', KEK).update('camstack-keychain-v1').digest('hex')
}

export function oldMqttCiphertext(): string {
  const key = scryptSync(PASSPHRASE, Buffer.from('camstack-mqtt-broker:v1', 'utf-8'), 32)
  const [iv, tag, ct] = gcm(key, Buffer.from(MQTT_PLAINTEXT), '')
  return `enc:v1:${iv}:${tag}:${ct}`
}

function value(ref: string, plain: string): string {
  const [iv, tag, ct] = gcm(DEK, Buffer.from(plain), ref)
  return `ck1.${KEY_ID}.${iv}.${tag}.${ct}`
}

export interface Fixture {
  readonly root: string
  readonly db: string
  readonly backup: string
  readonly keyFile: string
  /** The value of the system secret row exactly as written, to prove it is byte-identical later. */
  readonly systemCiphertext: string
}

function write(root: string, rel: string, content: string): void {
  const file = path.join(root, rel)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content)
}

export interface FixtureOptions {
  /** Add a row that makes the generic rewrite collide on a primary key. */
  readonly collide?: boolean
  /** The data directory's own name (default `data`). */
  readonly rootName?: string
  /** A virtual table that carries the old scope. */
  readonly virtualTable?: boolean
}

export function makeFixture(options: FixtureOptions = {}): Fixture {
  const base = mkdtempSync(path.join(tmpdir(), 'mfc-'))
  const root = path.join(base, options.rootName ?? 'data')
  mkdirSync(root)
  write(root, '.camstack-seed-version', 'abc')
  write(root, '.keychain/master.key', `${KEK.toString('base64')}\n`)
  for (const f of ['camstack.crt', 'camstack.key', 'camstack-ca.crt', 'camstack-ca.key']) {
    write(root, `tls/${f}`, 'pem')
  }
  const pkg = {
    name: '@camstack/addon-x',
    version: '1.2.3',
    dependencies: { '@camstack/types': '*', zod: '^4' },
    camstack: { addons: [{ id: 'x', marker: MARKER }] },
  }
  write(root, 'addons/@camstack/addon-x/package.json', JSON.stringify(pkg, null, 2))
  write(root, 'addons/@camstack/addon-x/dist/index.js', 'export {}')
  write(root, 'addons/@camstack/addon-x/.camstack-native-deps-installed', '')
  write(root, 'addons/.backups/@camstack/addon-x/old/package.json', '{}')
  write(
    root,
    'addons/manifest.json',
    JSON.stringify({
      version: 1,
      addons: {
        '@camstack/addon-x': { name: '@camstack/addon-x', lastBackupDir: '/data/addons/.backups/@camstack/addon-x/t' },
      },
    }),
  )
  write(root, 'addons-data/mqtt-broker/.secret-key', PASSPHRASE)
  write(root, 'addons-data/sqlite-settings/events.db', 'not-a-real-db')
  write(root, 'addons-data/sqlite-settings/camstack.db.pre-migration/snap.db', 'snap')
  write(root, 'backups/b1/.camstack-backup-manifest.json', '{"v":1}')
  write(root, 'backups/old.tgz', 'archive-bytes')

  const dbFile = path.join(root, 'addons-data/sqlite-settings/camstack.db')
  const db = new DatabaseSync(dbFile)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('CREATE TABLE "@camstack/addon-x:addon-settings" (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL)')
  db.prepare('INSERT INTO "@camstack/addon-x:addon-settings" VALUES (?, ?)').run(
    'cfg',
    JSON.stringify({ marker: MARKER, token: { $secret: OLD_REF, v: 1 }, peer: '@camstack/addon-y' }),
  )
  db.exec('CREATE TABLE _collection_declarations (name TEXT PRIMARY KEY NOT NULL, decl TEXT NOT NULL)')
  db.prepare('INSERT INTO _collection_declarations VALUES (?, ?)').run('@camstack/addon-x:addon-settings', '{}')
  db.exec('CREATE TABLE bindings (id TEXT PRIMARY KEY NOT NULL, addonId TEXT NOT NULL, note TEXT)')
  db.prepare('INSERT INTO bindings VALUES (?, ?, ?)').run('b1', '@camstack/addon-x', 'mount /opt/camstack-hub/x')
  if (options.collide === true) {
    db.prepare('INSERT INTO bindings VALUES (?, ?, ?)').run('@camstack/addon-z', 'z', null)
    db.prepare('INSERT INTO bindings VALUES (?, ?, ?)').run('@dominevo/addon-z', 'z', null)
  }
  db.exec('CREATE INDEX idx_camstack_addon ON bindings (addonId)')
  db.exec(
    'CREATE TABLE "keychain:keys" (wrapId TEXT PRIMARY KEY NOT NULL, keyId TEXT NOT NULL, wrappedDek TEXT NOT NULL, kekFingerprint TEXT NOT NULL, kekSource TEXT NOT NULL, createdAt INTEGER NOT NULL, state TEXT NOT NULL, recoveryDownloadedAt INTEGER)',
  )
  const [wiv, wtag, wct] = gcm(KEK, DEK, `camstack-keychain-dek:${KEY_ID}`)
  db.prepare('INSERT INTO "keychain:keys" VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    'w1',
    KEY_ID,
    `kw1.${wiv}.${wtag}.${wct}`,
    oldFingerprint(),
    'file',
    1,
    'active',
    null,
  )
  db.exec(
    'CREATE TABLE "keychain:secrets" (ref TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, scope TEXT NOT NULL, fieldPath TEXT NOT NULL, ciphertext TEXT NOT NULL, keyId TEXT NOT NULL, version INTEGER NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, updatedBy TEXT NOT NULL, lastReadAt INTEGER)',
  )
  const systemCiphertext = value(SYSTEM_REF, SYSTEM_SECRET_PLAINTEXT)
  const insert = db.prepare('INSERT INTO "keychain:secrets" VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  insert.run(OLD_REF, '@camstack/addon-x', 'global', 'token', value(OLD_REF, SECRET_PLAINTEXT), KEY_ID, 1, 1, 1, 'u', null)
  insert.run(SYSTEM_REF, 'system', 'global', 'jwtKey', systemCiphertext, KEY_ID, 1, 1, 1, 'u', null)
  insert.run(INNER_REF, 'system', 'addon:@camstack/y', 'apiKey', value(INNER_REF, INNER_PLAINTEXT), KEY_ID, 1, 1, 1, 'u', null)
  db.exec('CREATE TABLE markers (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL)')
  db.prepare('INSERT INTO markers VALUES (?, ?)').run('m', JSON.stringify({ apiKey: { $secret: INNER_REF } }))
  if (options.virtualTable === true) db.exec('CREATE VIRTUAL TABLE "@camstack/x:fts" USING fts5(body)')
  db.exec('CREATE TABLE brokers (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL)')
  db.prepare('INSERT INTO brokers VALUES (?, ?)').run('mq', JSON.stringify({ password: oldMqttCiphertext() }))
  db.exec(
    'CREATE TABLE device_credentials (id TEXT PRIMARY KEY NOT NULL, userId TEXT NOT NULL, deviceName TEXT NOT NULL, platform TEXT NOT NULL, enrolledVia TEXT NOT NULL, fingerprint TEXT NOT NULL, serial TEXT NOT NULL, publicKey TEXT NOT NULL, issuedAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL, lastUsedAt INTEGER, revokedAt INTEGER)',
  )
  const cred = db.prepare('INSERT INTO device_credentials VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const future = Date.now() + 86_400_000
  cred.run('c-live', 'u1', 'Anna iPhone', 'ios', 'qr', 'f', 's', 'p', 1, future, 5, null)
  cred.run('c-revoked', 'u1', 'Old iPad', 'ios', 'qr', 'f', 's', 'p', 1, future, 5, 7)
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  db.close()

  const backup = path.join(base, 'backup')
  write(base, 'backup/addons-data/sqlite-settings/camstack.db', 'copy-of-the-db')
  write(base, 'backup/.keychain/master.key', 'copy-of-the-key')
  return {
    root,
    db: dbFile,
    backup,
    keyFile: path.join(root, '.keychain/master.key'),
    systemCiphertext,
  }
}
