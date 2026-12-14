import { createRecordsAccess } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  localAuthRecordKinds,
  localAuthRecordStoresOf,
} from '../../builtins/local-auth/record-kinds.js'
import { makeRecordsWorld } from '../../builtins/sqlite-storage/__tests__/support/records-world.js'
import { AuthAuditLog } from '../auth-audit-log.js'
import { listAuthAuditSource } from '../auth-audit-source.js'

async function realLog(): Promise<AuthAuditLog> {
  const world = makeRecordsWorld()
  await world.provider.init()
  const records = createRecordsAccess({
    owner: 'local-auth',
    transport: world.transportFor('local-auth'),
    secrets: null,
  })
  await records.declare(localAuthRecordKinds)
  let now = 1_000
  return new AuthAuditLog(
    { authAuditKind: localAuthRecordStoresOf(records).authAudit },
    null,
    () => (now += 10),
  )
}

describe('local-auth audit-source adapter', () => {
  it('maps real auth_audit rows to the common shape without changing them', async () => {
    const log = await realLog()
    await log.record({
      action: 'admin-token-created',
      userId: 'u-1',
      credentialId: 'tok-1',
      ip: '192.0.2.8',
      detail: { name: 'ci' },
    })
    await log.record({ action: 'device-credential-login-refused', credentialId: 'dev-9' })

    const page = await listAuthAuditSource(log, { limit: 10 })
    expect(page.hasMore).toBe(false)
    expect(page.rows).toHaveLength(2)
    const [refused, created] = page.rows
    expect(refused).toMatchObject({
      source: 'local-auth',
      action: 'device-credential-login-refused',
      actorUserId: 'system',
      outcome: 'failed',
      subject: { kind: 'credential', id: 'dev-9' },
    })
    expect(created).toMatchObject({
      action: 'admin-token-created',
      actorUserId: 'u-1',
      outcome: 'ok',
      subject: { kind: 'credential', id: 'tok-1' },
      detail: { name: 'ci', ip: '192.0.2.8' },
    })
    // The legacy reader still serves the same rows.
    expect((await log.list({ limit: 10 })).map((r) => r.id)).toEqual(page.rows.map((r) => r.id))
  })

  it('filters by action and window and pages by cursor', async () => {
    const log = await realLog()
    for (let i = 0; i < 5; i += 1) await log.record({ action: 'token-minted', userId: 'u-1' })
    await log.record({ action: 'token-revoked', userId: 'u-1' })

    const first = await listAuthAuditSource(log, { limit: 2, action: 'token-minted' })
    expect(first.rows).toHaveLength(2)
    expect(first.hasMore).toBe(true)
    const last = first.rows[1]
    if (last === undefined) throw new Error('no row')
    const second = await listAuthAuditSource(log, {
      limit: 10,
      action: 'token-minted',
      cursor: { at: last.at, id: last.id },
    })
    expect(second.rows).toHaveLength(3)
    expect(second.hasMore).toBe(false)

    const windowed = await listAuthAuditSource(log, { limit: 10, since: last.at })
    expect(windowed.rows.every((r) => r.at >= last.at)).toBe(true)
  })
})
