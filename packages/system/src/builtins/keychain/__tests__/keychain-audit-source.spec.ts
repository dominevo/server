import { describe, expect, it } from 'vitest'
import { listKeychainAuditSource } from '../keychain-audit-source.js'

const entries = [
  {
    id: 'k3',
    at: 300,
    action: 'reveal' as const,
    actor: 'user:u-7',
    ref: 'device:5:pw',
    detail: null,
  },
  {
    id: 'k2',
    at: 200,
    action: 'put' as const,
    actor: 'addon:onvif',
    ref: 'device:5:pw',
    detail: 'v2',
  },
  { id: 'k1', at: 100, action: 'initialize' as const, actor: 'system', ref: null, detail: null },
]

describe('keychain audit-source adapter', () => {
  it('maps a real keychain audit entry: a user is the actor, an addon is the system acting', async () => {
    const page = await listKeychainAuditSource(async () => entries, { limit: 10 })
    expect(page.rows[0]).toMatchObject({
      source: 'keychain',
      action: 'reveal',
      actorUserId: 'u-7',
      subject: { kind: 'secret', id: 'device:5:pw' },
      outcome: 'ok',
    })
    expect(page.rows[1]).toMatchObject({
      actorUserId: 'system',
      detail: { actor: 'addon:onvif', note: 'v2' },
    })
    expect(page.rows[2]?.subject).toBeUndefined()
  })

  it('applies the filters and the limit', async () => {
    const page = await listKeychainAuditSource(async () => entries, {
      limit: 1,
      since: 150,
    })
    expect(page.rows.map((r) => r.id)).toEqual(['k3'])
    expect(page.hasMore).toBe(true)
  })
})
