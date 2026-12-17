import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger, SettingsStoreClient } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADMIN_PASSWORD_RESET_TRIGGER,
  reconcileAdminAccountAtBoot,
} from '../../builtins/local-auth/admin-account-boot.js'
import { seedLegacyAdmin } from './legacy-seeded-admin.js'
import { AuthManager } from '../auth-manager.js'
import { staticJwtSigningKey } from '../jwt-signing-key.js'
import {
  FIRST_BOOT_ADMIN_PASSWORD,
  FIRST_BOOT_ADMIN_USERNAME,
  UserManager,
} from '../user-manager.js'

/**
 * NOTHING seeds an admin any more (D1141): a fresh hub waits for the first-admin
 * screen. A hub seeded earlier holds `admin` / `changeme` — never configured: no
 * env variable and no config.yaml key carries an admin credential (D797) — and keeps
 * its forced first-sign-in change. These specs plant that legacy state.
 *
 * The defect D728 fixed still holds: every boot used to compare the stored
 * hash with the configured password and rewrite it — so a password the
 * operator changed in the admin UI went back at the next restart. These tests
 * boot a REAL `UserManager` + `AuthManager` (bcrypt) over one in-memory users
 * table, change the password the way the UI does (`resetPassword`), and boot
 * again.
 */

interface Row {
  readonly id: string
  readonly data: Record<string, unknown>
}

/** One in-memory `users` table, shared across "boots". */
function makeUsersTable(): Map<string, Row> {
  return new Map<string, Row>()
}

function storeOver(rows: Map<string, Row>): SettingsStoreClient {
  const matches = (row: Row, where: Record<string, unknown> | undefined): boolean =>
    where === undefined || Object.entries(where).every(([k, v]) => row.data[k] === v)
  const client = {
    query: {
      query: async (input: { filter?: { where?: Record<string, unknown> } }) =>
        [...rows.values()].filter((r) => matches(r, input.filter?.where)),
    },
    insert: {
      mutate: async (input: { record: Row }) => {
        rows.set(input.record.id, input.record)
      },
    },
    update: {
      mutate: async (input: { id: string; data: Record<string, unknown> }) => {
        rows.set(input.id, { id: input.id, data: input.data })
      },
    },
    delete: {
      mutate: async (input: { key: string }) => {
        rows.delete(input.key)
      },
    },
  }
  // Type boundary: `SettingsStoreClient` is the generated tRPC client; the
  // user manager calls only the four procedures implemented above.
  return client as unknown as SettingsStoreClient
}

function logger(): IScopedLogger & {
  warn: ReturnType<typeof vi.fn>
  info: ReturnType<typeof vi.fn>
} {
  const log = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    withTags: () => log,
    child: () => log,
  }
  // Type boundary: the scoped logger's full surface is not exercised here.
  return log as unknown as IScopedLogger & {
    warn: ReturnType<typeof vi.fn>
    info: ReturnType<typeof vi.fn>
  }
}

/** One hub boot. Nothing about the admin is configurable any more. */
function bootUsers(rows: Map<string, Row>): UserManager {
  const auth = new AuthManager({ get: () => undefined }, undefined, staticJwtSigningKey('secret'))
  return new UserManager({ getStore: () => storeOver(rows) }, auth)
}

let dataDir: string
const realFs = {
  exists: (p: string) => fs.existsSync(p),
  remove: (p: string) => fs.rmSync(p, { force: true }),
}

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-admin-seed-'))
})
afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true })
})

async function boot(rows: Map<string, Row>) {
  const users = bootUsers(rows)
  const log = logger()
  const result = await reconcileAdminAccountAtBoot({ users, dataDir, fs: realFs, logger: log })
  return { users, log, result }
}

/** A hub seeded before D1141: the `admin` / `changeme` account exists, then it boots. */
async function bootLegacy(rows: Map<string, Row>) {
  await seedLegacyAdmin(bootUsers(rows))
  return boot(rows)
}

describe('admin password across restarts', () => {
  it('seeds nothing on a fresh hub: no user exists, and boot says it waits for the first admin', async () => {
    const rows = makeUsersTable()
    const { users, result, log } = await boot(rows)
    expect(result.outcome.kind).toBe('none')
    expect(await users.listAll()).toEqual([])
    expect(await users.needsAdmin()).toBe(true)
    expect(log.info.mock.calls.some((c) => JSON.stringify(c).includes('seeded'))).toBe(false)
  })

  it('keeps a password changed in the UI across restarts', async () => {
    const rows = makeUsersTable()
    const first = await bootLegacy(rows)
    const admin = await first.users.findByUsername('admin')
    if (!admin) throw new Error('admin not seeded')
    await first.users.resetPassword(admin.id, 'operator-chosen')

    const second = await boot(rows)
    expect(second.result.outcome.kind).toBe('exists')
    expect(await second.users.validateCredentials('admin', 'operator-chosen')).not.toBeNull()
    expect(await second.users.validateCredentials('admin', 'changeme')).toBeNull()
  })

  it('the first-boot credentials are admin / changeme', () => {
    expect(FIRST_BOOT_ADMIN_USERNAME).toBe('admin')
    expect(FIRST_BOOT_ADMIN_PASSWORD).toBe('changeme')
  })

  it('does not create `admin` when another admin account already exists', async () => {
    const rows = makeUsersTable()
    const users = bootUsers(rows)
    await users.create({ username: 'operator', password: 'pw', isAdmin: true })
    const outcome = await users.ensureAdminExists()
    expect(outcome.kind).toBe('none')
    expect(await users.findByUsername('admin')).toBeNull()
  })

  it('never overwrites an existing `admin` user, admin or not', async () => {
    const rows = makeUsersTable()
    const users = bootUsers(rows)
    await users.create({ username: 'admin', password: 'mine', isAdmin: false })
    const outcome = await users.ensureAdminExists()
    expect(outcome.kind).toBe('exists')
    expect(await users.validateCredentials('admin', 'mine')).not.toBeNull()
    expect(await users.validateCredentials('admin', 'changeme')).toBeNull()
  })

  it('ignores the retired DOMINEVO_ADMIN_USER / DOMINEVO_ADMIN_PASS variables', async () => {
    vi.stubEnv('DOMINEVO_ADMIN_USER', 'root')
    vi.stubEnv('DOMINEVO_ADMIN_PASS', 'from-env')
    try {
      const rows = makeUsersTable()
      const { users, result } = await boot(rows)
      expect(result.outcome).toEqual({ kind: 'none' })
      expect(await users.findByUsername('root')).toBeNull()
      expect(await users.findByUsername('admin')).toBeNull()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('the one-shot reset trigger', () => {
  it('resets `admin` to changeme once, then deletes the trigger', async () => {
    const rows = makeUsersTable()
    const first = await bootLegacy(rows)
    const admin = await first.users.findByUsername('admin')
    if (!admin) throw new Error('admin not seeded')
    await first.users.resetPassword(admin.id, 'forgotten')

    const trigger = path.join(dataDir, ADMIN_PASSWORD_RESET_TRIGGER)
    fs.writeFileSync(trigger, '')
    const second = await boot(rows)
    expect(second.result.outcome.kind).toBe('reset')
    expect(await second.users.validateCredentials('admin', 'changeme')).not.toBeNull()
    expect(fs.existsSync(trigger)).toBe(false)

    // The operator sets a new password; the trigger is gone, so it survives.
    await second.users.resetPassword(admin.id, 'new-one')
    const third = await boot(rows)
    expect(third.result.outcome.kind).toBe('exists')
    expect(await third.users.validateCredentials('admin', 'new-one')).not.toBeNull()
  })
})

describe('the default-password warning', () => {
  it('warns on every boot while the admin still signs in with the default — by hash', async () => {
    const rows = makeUsersTable()
    const first = await bootLegacy(rows)
    expect(first.result.usesDefaultPassword).toBe(true)
    const second = await boot(rows)
    expect(second.result.usesDefaultPassword).toBe(true)
    const warned = second.log.warn.mock.calls.map((c) => JSON.stringify(c))
    expect(warned.some((line) => line.includes('default password'))).toBe(true)
    expect(warned.some((line) => line.includes('changeme'))).toBe(false)
  })

  it('stops warning once the password was changed', async () => {
    const rows = makeUsersTable()
    const first = await bootLegacy(rows)
    const admin = await first.users.findByUsername('admin')
    if (!admin) throw new Error('admin not seeded')
    await first.users.resetPassword(admin.id, 'operator-chosen')
    const second = await boot(rows)
    expect(second.result.usesDefaultPassword).toBe(false)
    expect(second.log.warn).not.toHaveBeenCalled()
  })
})

describe('the reset trigger targets the emergency account', () => {
  it('resets the break-glass holder whatever its name, not an `admin` bystander', async () => {
    const rows = makeUsersTable()
    const users = bootUsers(rows)
    const holder = await users.create({
      username: 'boss',
      password: 'forgotten-pw',
      isAdmin: true,
      breakGlass: true,
    })
    await users.create({ username: 'admin', password: 'keeps-this', isAdmin: false })
    const trigger = path.join(dataDir, ADMIN_PASSWORD_RESET_TRIGGER)
    fs.writeFileSync(trigger, '')
    const { result } = await boot(rows)
    expect(result.outcome).toEqual({ kind: 'reset', username: 'boss' })
    expect(await users.validateCredentials('boss', 'changeme')).not.toBeNull()
    expect((await users.findById(holder.id))?.breakGlass).toBe(true)
    expect(await users.validateCredentials('admin', 'keeps-this')).not.toBeNull()
    expect(fs.existsSync(trigger)).toBe(false)
  })

  it('no target: warns, leaves the trigger in place and resets nothing', async () => {
    const rows = makeUsersTable()
    const trigger = path.join(dataDir, ADMIN_PASSWORD_RESET_TRIGGER)
    fs.writeFileSync(trigger, '')
    const { result, log } = await boot(rows)
    expect(result.outcome.kind).toBe('none')
    expect(fs.existsSync(trigger)).toBe(true)
    const warned = log.warn.mock.calls.map((c) => JSON.stringify(c))
    expect(warned.some((l) => l.includes('left in place'))).toBe(true)
  })
})
