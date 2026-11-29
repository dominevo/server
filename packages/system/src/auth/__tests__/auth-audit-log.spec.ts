import { createRecordsAccess, type SettingsStoreClient } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeStore } from '../../builtins/local-auth/__tests__/memory-settings-store.js'
import {
  localAuthRecordKinds,
  localAuthRecordStoresOf,
} from '../../builtins/local-auth/record-kinds.js'
import { makeRecordsWorld } from '../../builtins/sqlite-storage/__tests__/support/records-world.js'
import { AuthAuditLog } from '../auth-audit-log.js'

async function seed(log: AuthAuditLog): Promise<void> {
  await log.record({
    action: 'credential-used',
    userId: 'u-1',
    credentialId: 'tok-1',
    detail: { kind: 'credential-token', credentialId: 'tok-1', client: 'curl/8', requests: 0 },
  })
  await log.record({ action: 'credential-used', userId: 'u-1', credentialId: 'tok-2' })
  await log.record({
    action: 'credential-used',
    userId: 'u-1',
    credentialId: 'tok-1',
    ip: '192.0.2.8',
  })
}

describe('AuthAuditLog — per-credential history', () => {
  it('lists only the rows of the credential asked for, newest first (records kind)', async () => {
    const world = makeRecordsWorld()
    await world.provider.init()
    const records = createRecordsAccess({
      owner: 'local-auth',
      transport: world.transportFor('local-auth'),
      secrets: null,
    })
    await records.declare(localAuthRecordKinds)
    let now = 1
    const log = new AuthAuditLog(
      { authAuditKind: localAuthRecordStoresOf(records).authAudit },
      null,
      () => now++,
    )
    await seed(log)
    const rows = await log.list({ credentialId: 'tok-1' })
    expect(rows.map((r) => r.credentialId)).toEqual(['tok-1', 'tok-1'])
    expect(rows[0]?.ip).toBe('192.0.2.8')
    expect(rows[1]?.detail).toMatchObject({ client: 'curl/8', requests: 0 })
  })

  it('lists only the rows of the credential asked for (legacy store)', async () => {
    const log = new AuthAuditLog(makeStore() as unknown as SettingsStoreClient)
    await seed(log)
    const rows = await log.list({ credentialId: 'tok-2' })
    expect(rows.map((r) => r.credentialId)).toEqual(['tok-2'])
  })
})

describe('AuthAuditLog', () => {
  it('records events and lists them newest first, per user', async () => {
    let now = 1
    const log = new AuthAuditLog(makeStore() as unknown as SettingsStoreClient, null, () => now)
    await log.record({
      action: 'second-factor-skipped',
      userId: 'u-1',
      ip: '192.168.1.4',
      detail: { method: 'password' },
    })
    now = 2
    await log.record({ action: 'admin-token-used', userId: 'u-2', detail: { path: '/trpc/x' } })
    const all = await log.list()
    expect(all.map((r) => r.action)).toEqual(['admin-token-used', 'second-factor-skipped'])
    expect(all[1]).toMatchObject({
      userId: 'u-1',
      ip: '192.168.1.4',
      detail: { method: 'password' },
    })
    expect((await log.list({ userId: 'u-1' })).length).toBe(1)
  })

  it('never throws when the store does — it logs instead', async () => {
    const error = vi.fn()
    const broken = {
      insert: {
        mutate: async () => {
          throw new Error('disk full')
        },
      },
    }
    const log = new AuthAuditLog(
      broken as unknown as SettingsStoreClient,
      {
        info: vi.fn(),
        error,
        warn: vi.fn(),
        debug: vi.fn(),
        child: vi.fn(),
        withTags: vi.fn(),
      } as never,
    )
    await expect(log.record({ action: 'admin-token-created' })).resolves.toBeUndefined()
    expect(error).toHaveBeenCalled()
  })
})
