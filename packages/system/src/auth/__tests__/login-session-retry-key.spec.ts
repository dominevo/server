import * as crypto from 'node:crypto'
import { createRecordsAccess, type IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { localAuthRecordKinds } from '../../builtins/local-auth/record-kinds.js'
import { makeRecordsWorld } from '../../builtins/sqlite-storage/__tests__/support/records-world.js'
import { LoginSessionManager, type LoginSessionRefresh } from '../login-session-manager.js'

/**
 * The retry key of a session renewal (D812, planning#1317): a renewal whose
 * answer was lost is asked again with the same key and answered with the SAME
 * token. Over the real records engine, so a field the row schema forgets is a
 * field a restart loses.
 */

const DAY = 86_400_000
const MONTH = 30 * DAY
const AFTER_GRACE = 10 * 60_000

const newKey = (): string => crypto.randomBytes(32).toString('base64url')

function tokenOf(result: LoginSessionRefresh): string {
  if (!result.ok) throw new Error(`refused: ${result.reason}`)
  return result.refreshToken
}

async function world() {
  const records = makeRecordsWorld()
  await records.provider.init()
  const written: string[] = []
  const logged: string[] = []
  const state = { now: 1_000_000_000, failWrites: false }
  const inner = records.transportFor('local-auth')
  const access = createRecordsAccess({
    owner: 'local-auth',
    transport: {
      ...inner,
      put: async (input) => {
        if (state.failWrites) throw new Error('disk I/O error')
        written.push(JSON.stringify(input))
        return inner.put(input)
      },
    },
    secrets: null,
  })
  await access.declare(localAuthRecordKinds)
  const sessionsKind = access.kind(localAuthRecordKinds['login-sessions'])
  const cutoffsKind = access.kind(localAuthRecordKinds['login-session-cutoffs'])
  const log =
    (level: string) =>
    (message: string, extra?: unknown): void => {
      logged.push(`${level} ${message} ${JSON.stringify(extra ?? {})}`)
    }
  const logger: IScopedLogger = {
    info: log('info'),
    warn: log('warn'),
    error: log('error'),
    debug: log('debug'),
    child: () => logger,
    withTags: () => logger,
  }
  const start = async (): Promise<LoginSessionManager> => {
    const sessions = new LoginSessionManager(
      { sessionsKind, cutoffsKind },
      { now: () => state.now, logger },
    )
    await sessions.load()
    return sessions
  }
  const sessions = await start()
  const created = await sessions.create({
    userId: 'u-1',
    lifetimeMs: MONTH,
    refreshable: true,
    method: 'password',
  })
  return {
    sessions,
    /** A new manager over the same rows: the hub restarted. */
    restart: start,
    state,
    written,
    logged,
    sessionsKind,
    id: created.session.id,
    r1: created.refreshToken ?? '',
  }
}

describe('LoginSessionManager — the retry key of a renewal', () => {
  it('lost once: the repeat gets the same token, long after the grace, and rotates nothing', async () => {
    const w = await world()
    const k1 = newKey()
    const first = await w.sessions.refresh(w.r1, MONTH, k1)
    const r2 = tokenOf(first)
    expect(r2).toMatch(/^csr_[A-Za-z0-9_-]{43}$/)
    expect(r2).not.toBe(w.r1)
    w.state.now += AFTER_GRACE
    const repeat = await w.sessions.refresh(w.r1, MONTH, k1)
    expect(tokenOf(repeat)).toBe(r2)
    expect(repeat.ok && first.ok && repeat.session).toEqual(first.ok && first.session)
    expect(tokenOf(await w.sessions.refresh(w.r1, MONTH, k1))).toBe(r2)
    expect(w.sessions.check(w.id).state).toBe('active')
  })

  it('lost on two renewals in a row: each repeat gets the token of its own renewal', async () => {
    const w = await world()
    const [k1, k2] = [newKey(), newKey()]
    await w.sessions.refresh(w.r1, MONTH, k1)
    w.state.now += AFTER_GRACE
    const r2 = tokenOf(await w.sessions.refresh(w.r1, MONTH, k1))
    const r3 = tokenOf(await w.sessions.refresh(r2, MONTH, k2))
    w.state.now += AFTER_GRACE
    expect(tokenOf(await w.sessions.refresh(r2, MONTH, k2))).toBe(r3)
    expect(tokenOf(await w.sessions.refresh(r3, MONTH, newKey()))).not.toBe(r3)
    expect(w.sessions.check(w.id).state).toBe('active')
  })

  it('an aborted request that arrives after the retry does not replace the token the retry got', async () => {
    const w = await world()
    const k1 = newKey()
    const retry = tokenOf(await w.sessions.refresh(w.r1, MONTH, k1))
    w.state.now += 5_000
    expect(tokenOf(await w.sessions.refresh(w.r1, MONTH, k1))).toBe(retry)
    w.state.now += AFTER_GRACE
    expect((await w.sessions.refresh(retry, MONTH, newKey())).ok).toBe(true)
  })

  it('two at the same moment give one token', async () => {
    const w = await world()
    const k1 = newKey()
    const [a, b] = await Promise.all([
      w.sessions.refresh(w.r1, MONTH, k1),
      w.sessions.refresh(w.r1, MONTH, k1),
    ])
    expect(tokenOf(a)).toBe(tokenOf(b))
  })

  it('SECURITY: once the new token was used, a late repeat names no session and ends nothing', async () => {
    const w = await world()
    const k1 = newKey()
    const r2 = tokenOf(await w.sessions.refresh(w.r1, MONTH, k1))
    const r3 = tokenOf(await w.sessions.refresh(r2, MONTH, newKey()))
    for (const wait of [0, AFTER_GRACE]) {
      w.state.now += wait
      expect(await w.sessions.refresh(w.r1, MONTH, k1)).toEqual({ ok: false, reason: 'unknown' })
      expect(w.sessions.check(w.id).state).toBe('active')
    }
    expect((await w.sessions.refresh(r3, MONTH)).ok).toBe(true)
  })

  it.each([
    ['another key', () => newKey()],
    ['no key', () => undefined],
  ])('the replaced token with %s, inside 30 s: rotated as before, never the same token', async (_name, key) => {
    const w = await world()
    const r2 = tokenOf(await w.sessions.refresh(w.r1, MONTH, newKey()))
    w.state.now += 30_000
    const other = tokenOf(await w.sessions.refresh(w.r1, MONTH, key()))
    expect(other).not.toBe(r2)
    expect((await w.sessions.refresh(other, MONTH)).ok).toBe(true)
  })

  it.each([
    ['another key', () => newKey()],
    ['no key', () => undefined],
  ])('SECURITY: the replaced token with %s, after 30 s: theft, the session ends', async (_name, key) => {
    const w = await world()
    const k1 = newKey()
    const r2 = tokenOf(await w.sessions.refresh(w.r1, MONTH, k1))
    w.state.now += 30_001
    expect(await w.sessions.refresh(w.r1, MONTH, key())).toEqual({ ok: false, reason: 'reused' })
    expect(w.sessions.check(w.id).state).toBe('revoked')
    expect(await w.sessions.refresh(w.r1, MONTH, k1)).toEqual({ ok: false, reason: 'revoked' })
    expect((await w.sessions.refresh(r2, MONTH, k1)).ok).toBe(false)
  })

  it('SECURITY: a repeat does not restart the 30 s of the token without its key', async () => {
    const w = await world()
    const k1 = newKey()
    await w.sessions.refresh(w.r1, MONTH, k1)
    w.state.now += 29_000
    await w.sessions.refresh(w.r1, MONTH, k1)
    w.state.now += 2_000
    expect(await w.sessions.refresh(w.r1, MONTH)).toEqual({ ok: false, reason: 'reused' })
  })

  it('a key sent with a replaced token inside the grace is not remembered for the token in between', async () => {
    const w = await world()
    const k2 = newKey()
    const r2 = tokenOf(await w.sessions.refresh(w.r1, MONTH, newKey()))
    await w.sessions.refresh(w.r1, MONTH, k2)
    // r2 is now the replaced token, and k2 was never sent with it.
    const next = tokenOf(await w.sessions.refresh(r2, MONTH, k2))
    expect((await w.sessions.refresh(next, MONTH)).ok).toBe(true)
  })

  it('a key sent only at the repeat does not extend the grace of a renewal made without one', async () => {
    const w = await world()
    await w.sessions.refresh(w.r1, MONTH)
    w.state.now += AFTER_GRACE
    expect(await w.sessions.refresh(w.r1, MONTH, newKey())).toEqual({ ok: false, reason: 'reused' })
  })

  it('a hub restart between the request and the repeat: still the same token', async () => {
    const w = await world()
    const k1 = newKey()
    const r2 = tokenOf(await w.sessions.refresh(w.r1, MONTH, k1))
    w.state.now += AFTER_GRACE
    const reborn = await w.restart()
    expect(tokenOf(await reborn.refresh(w.r1, MONTH, k1))).toBe(r2)
    expect((await reborn.refresh(r2, MONTH, newKey())).ok).toBe(true)
  })

  it('SECURITY: a repeat on a revoked or an expired session is refused', async () => {
    const revoked = await world()
    const k1 = newKey()
    await revoked.sessions.refresh(revoked.r1, MONTH, k1)
    await revoked.sessions.revoke(revoked.id, 'logout')
    expect(await revoked.sessions.refresh(revoked.r1, MONTH, k1)).toEqual({
      ok: false,
      reason: 'revoked',
    })
    const expired = await world()
    await expired.sessions.refresh(expired.r1, DAY, k1)
    expired.state.now += DAY + 1
    expect(await expired.sessions.refresh(expired.r1, DAY, k1)).toEqual({
      ok: false,
      reason: 'expired',
    })
  })

  it('a client without a key: two renewals inside the grace still give two tokens', async () => {
    const w = await world()
    const a = tokenOf(await w.sessions.refresh(w.r1, MONTH))
    const b = tokenOf(await w.sessions.refresh(w.r1, MONTH))
    expect(a).not.toBe(b)
    // …and a write that fails is still answered, as before.
    w.state.failWrites = true
    expect((await w.sessions.refresh(b, MONTH)).ok).toBe(true)
  })

  it('a write that fails hands out no token; the repeat writes it, then hands it out', async () => {
    const w = await world()
    const k1 = newKey()
    w.state.failWrites = true
    await expect(w.sessions.refresh(w.r1, MONTH, k1)).rejects.toThrow(/could not be saved/)
    // Still failing: the repeat must not hand out a token only this process knows.
    await expect(w.sessions.refresh(w.r1, MONTH, k1)).rejects.toThrow(/could not be saved/)
    w.state.failWrites = false
    w.state.now += AFTER_GRACE
    const r2 = tokenOf(await w.sessions.refresh(w.r1, MONTH, k1))
    const reborn = await w.restart()
    expect((await reborn.refresh(r2, MONTH, newKey())).ok).toBe(true)
  })

  it('a write that fails, then a restart: the first token renews again', async () => {
    const w = await world()
    const k1 = newKey()
    w.state.failWrites = true
    await expect(w.sessions.refresh(w.r1, MONTH, k1)).rejects.toThrow()
    w.state.failWrites = false
    const reborn = await w.restart()
    expect((await reborn.refresh(w.r1, MONTH, k1)).ok).toBe(true)
    expect(reborn.check(w.id).state).toBe('active')
  })

  it('a row stored before the key existed renews, and its repeat works', async () => {
    const w = await world()
    const row = await w.sessionsKind.get(w.id)
    if (row === null) throw new Error('no row')
    const old = Object.fromEntries(
      Object.entries(row.data).filter(([name]) => !name.startsWith('retry')),
    )
    const body = localAuthRecordKinds['login-sessions'].schema.parse(old)
    expect(Object.keys(body).some((name) => name.startsWith('retry'))).toBe(false)
    await w.sessionsKind.put({
      id: w.id,
      at: body.createdAt,
      expiresAt: body.expiresAt,
      data: body,
    })
    const hub = await w.restart()
    const k1 = newKey()
    const r2 = tokenOf(await hub.refresh(w.r1, MONTH, k1))
    w.state.now += AFTER_GRACE
    expect(tokenOf(await hub.refresh(w.r1, MONTH, k1))).toBe(r2)
  })

  it('each repeat is logged with the session, the user and the time since the renewal, and nothing secret', async () => {
    const w = await world()
    const k1 = newKey()
    const r2 = tokenOf(await w.sessions.refresh(w.r1, MONTH, k1))
    expect(w.logged).toEqual([])
    w.state.now += AFTER_GRACE
    await w.sessions.refresh(w.r1, MONTH, k1)
    w.state.now += 1_000
    await w.sessions.refresh(w.r1, MONTH, k1)
    const line = (sinceRotationMs: number): string =>
      `info A session renewal was repeated with its retry key ${JSON.stringify({
        meta: { sessionId: w.id, userId: 'u-1', sinceRotationMs },
      })}`
    expect(w.logged).toEqual([line(AFTER_GRACE), line(AFTER_GRACE + 1_000)])
    const row = (await w.sessionsKind.get(w.id))?.data
    const secrets = [w.r1, r2, k1, row?.refreshHash, row?.retryKeyHash, row?.retrySalt]
    for (const secret of secrets) {
      if (typeof secret !== 'string') throw new Error('a stored field is missing')
      expect(w.logged.join()).not.toContain(secret)
    }
  })

  it('SECURITY: no token and no key in a stored row, a log line, an error or a listed session', async () => {
    const w = await world()
    const k1 = newKey()
    const r2 = tokenOf(await w.sessions.refresh(w.r1, MONTH, k1))
    await w.sessions.refresh(w.r1, MONTH, k1)
    w.state.failWrites = true
    const error: unknown = await w.sessions.refresh(r2, MONTH, k1).catch((e: unknown) => e)
    w.state.failWrites = false
    w.state.now += AFTER_GRACE
    await w.sessions.refresh(r2, MONTH, newKey())
    expect(w.logged.length).toBeGreaterThanOrEqual(2)
    const said = [...w.written, ...w.logged, String(error)].join('\n')
    for (const secret of [w.r1, r2, k1]) {
      expect(said).not.toContain(secret)
      expect(said).not.toContain(secret.replace('csr_', ''))
    }
    const other = await world()
    await other.sessions.refresh(other.r1, MONTH, k1)
    expect(JSON.stringify(other.sessions.listForUser('u-1'))).not.toMatch(/retry|Hash|csr_/i)
  })
})
