import { describe, expect, it } from 'vitest'
import { grantsOf, makeRig, MIN, PIN, T0, unlockBy } from './rig.js'

const DEVICE = 7
const input = (over: { startsAt?: number; endsAt?: number } = {}) => ({
  deviceId: DEVICE,
  name: 'Guest',
  pin: PIN,
  startsAt: T0 + 10 * MIN,
  endsAt: T0 + 70 * MIN,
  ...over,
})

describe('guest access: the PIN is held nowhere', () => {
  it('is absent from the persisted grant, the logs, the return value and the alerts', async () => {
    const rig = makeRig()
    const created = await rig.reconciler.create(input())
    rig.clock.now = T0 + 10 * MIN
    await rig.reconciler.reconcileAll()
    rig.clock.now = T0 + 70 * MIN
    rig.lock.reachable = false
    await rig.reconciler.reconcileAll()
    await rig.reconciler.reconcileAll()

    const everything = JSON.stringify({
      created,
      stored: [...rig.stored.values()],
      logs: rig.log.lines,
      alerts: rig.raised,
    })
    expect(everything).not.toContain(PIN)
    // The PIN did reach the lock, so the check above is not vacuous.
    expect(rig.lock.calls).toContain('setCredential')
  })
})

describe('guest access: lifecycle on a fake clock', () => {
  it('scheduled -> active -> revoked, writing the PIN to a DISABLED user', async () => {
    const rig = makeRig()
    const created = await rig.reconciler.create(input())
    expect(created.ok).toBe(true)
    expect(rig.lock.users.get(3)).toEqual({ name: 'Guest', enabled: false, pin: PIN })
    expect(grantsOf(rig, DEVICE)).toMatchObject([{ state: 'scheduled', userIndex: 3 }])

    rig.clock.now = T0 + 9 * MIN
    await rig.reconciler.reconcileAll()
    expect(rig.lock.users.get(3)?.enabled).toBe(false)

    rig.clock.now = T0 + 10 * MIN
    await rig.reconciler.reconcileAll()
    expect(rig.lock.users.get(3)?.enabled).toBe(true)
    expect(grantsOf(rig, DEVICE)).toMatchObject([{ state: 'active' }])

    rig.clock.now = T0 + 70 * MIN
    await rig.reconciler.reconcileAll()
    expect(rig.lock.users.has(3)).toBe(false)
    expect(grantsOf(rig, DEVICE)).toMatchObject([{ state: 'revoked' }])
    // disabled, credential cleared, then deleted - in that order.
    expect(rig.lock.calls.slice(-3)).toEqual(['setUserEnabled', 'clearCredential', 'deleteUser'])
  })

  it('a pass is idempotent: running it again changes nothing', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input())
    rig.clock.now = T0 + 80 * MIN
    await rig.reconciler.reconcileAll()
    const before = rig.lock.calls.length
    await rig.reconciler.reconcileAll()
    await rig.reconciler.reconcileAll()
    expect(rig.lock.calls.length).toBe(before)
  })

  it('a window that started in the past is enabled at once', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input({ startsAt: T0 - MIN }))
    expect(rig.lock.users.get(3)?.enabled).toBe(true)
  })

  it('refuses an empty or over window and touches nothing', async () => {
    const rig = makeRig()
    const res = await rig.reconciler.create(input({ endsAt: T0 + 10 * MIN }))
    expect(res).toEqual({ ok: false, reason: 'invalid-window', code: null })
    expect(rig.lock.calls).toEqual([])
  })

  it('lists grants of a device, or of every device', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input())
    await rig.reconciler.create({ ...input(), deviceId: 9 })
    expect(await rig.reconciler.list(DEVICE)).toHaveLength(1)
    expect(await rig.reconciler.list(undefined)).toHaveLength(2)
  })

  it('an operator revoke ends an active grant now', async () => {
    const rig = makeRig()
    const created = await rig.reconciler.create(input({ startsAt: T0 - MIN }))
    if (!created.ok) throw new Error('create failed')
    const res = await rig.reconciler.revoke(created.grant.grantId)
    expect(res).toMatchObject({ ok: true, grant: { state: 'revoked' } })
    expect(rig.lock.users.has(3)).toBe(false)
    expect(await rig.reconciler.revoke('nope')).toEqual({
      ok: false,
      reason: 'grant-not-found',
      code: null,
    })
  })
})

describe('guest access: a lock offline at expiry', () => {
  it('goes revoke-pending, backs off with a WARN per attempt, and is revoked on reappearance', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input({ startsAt: T0 - MIN }))
    rig.lock.reachable = false
    rig.clock.now = T0 + 70 * MIN
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, DEVICE)).toMatchObject([
      { state: 'revoke-pending', revokeAttempts: 1, lastError: 'unreachable' },
    ])
    // inside the backoff nothing is tried
    const calls = rig.lock.calls.length
    rig.clock.now += 30_000
    await rig.reconciler.reconcileAll()
    expect(rig.lock.calls.length).toBe(calls)

    rig.clock.now += MIN
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, DEVICE)[0]?.revokeAttempts).toBe(2)
    const warns = rig.log.lines.filter((l) => l.level === 'warn' && /revoke/.test(l.msg))
    expect(warns).toHaveLength(2)
    expect(
      warns.every((l) => JSON.stringify(l.tags) === JSON.stringify({ deviceId: DEVICE })),
    ).toBe(true)

    // the lock reappears: the reachability edge retries without waiting for the backoff
    rig.lock.reachable = true
    await rig.reconciler.onDeviceOnline(DEVICE)
    expect(grantsOf(rig, DEVICE)).toMatchObject([{ state: 'revoked' }])
    expect(rig.lock.users.has(3)).toBe(false)
  })

  it('raises one alert once the attempts pass the bound, and clears it when revoked', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input({ startsAt: T0 - MIN }))
    rig.lock.reachable = false
    rig.clock.now = T0 + 70 * MIN
    for (let i = 0; i < 8; i += 1) {
      await rig.reconciler.reconcileAll()
      rig.clock.now += 20 * MIN
    }
    expect(rig.raised).toHaveLength(1)
    expect(rig.raised[0]).toMatchObject({ severity: 'error', category: 'lock-guest-access' })
    rig.lock.reachable = true
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, DEVICE)).toMatchObject([{ state: 'revoked' }])
    expect(rig.cleared).toEqual([rig.raised[0]?.id])
  })

  it('a stale table is refreshed once and the step retried', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input({ startsAt: T0 - MIN }))
    rig.lock.queued.set('setUserEnabled', [{ ok: false, reason: 'stale-table', code: null }])
    rig.clock.now = T0 + 70 * MIN
    await rig.reconciler.reconcileAll()
    expect(rig.lock.refreshes).toBe(1)
    expect(grantsOf(rig, DEVICE)).toMatchObject([{ state: 'revoked' }])
  })

  it('a lock that refuses for good marks the grant failed and alerts', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input({ startsAt: T0 - MIN }))
    rig.lock.queued.set('setUserEnabled', [{ ok: false, reason: 'read-only', code: null }])
    rig.clock.now = T0 + 70 * MIN
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, DEVICE)).toMatchObject([
      { state: 'failed', lastError: 'refused: read-only' },
    ])
    expect(rig.raised).toHaveLength(1)
  })
})

describe('guest access: compensation when the PIN cannot be written', () => {
  it('deletes the user, keeps no grant and returns the typed refusal', async () => {
    const rig = makeRig()
    rig.lock.queued.set('setCredential', [{ ok: false, reason: 'rejected', code: 2 }])
    const res = await rig.reconciler.create(input())
    expect(res).toEqual({ ok: false, reason: 'rejected', code: 2 })
    expect(rig.lock.users.size).toBe(0)
    expect(grantsOf(rig, DEVICE)).toEqual([])
    expect(JSON.stringify(rig.log.lines)).not.toContain(PIN)
  })

  it('a setCredential that throws is compensated the same way', async () => {
    const rig = makeRig()
    rig.lock.queued.set('setCredential', ['throw'])
    const res = await rig.reconciler.create(input())
    expect(res).toEqual({ ok: false, reason: 'unreachable', code: null })
    expect(rig.lock.users.size).toBe(0)
    expect(grantsOf(rig, DEVICE)).toEqual([])
  })

  it('when even the delete fails the grant is kept revoke-pending so the loop cleans it', async () => {
    const rig = makeRig()
    rig.lock.queued.set('setCredential', ['throw'])
    rig.lock.queued.set('deleteUser', ['throw'])
    const res = await rig.reconciler.create(input())
    expect(res.ok).toBe(false)
    expect(grantsOf(rig, DEVICE)).toMatchObject([{ state: 'revoke-pending' }])
    rig.clock.now += 2 * MIN
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, DEVICE)).toMatchObject([{ state: 'revoked' }])
    expect(rig.lock.users.size).toBe(0)
  })

  it('a refused createUser leaves nothing', async () => {
    const rig = makeRig()
    rig.lock.queued.set('createUser', [{ ok: false, reason: 'refresh-first', code: null }])
    const res = await rig.reconciler.create(input())
    expect(res).toEqual({ ok: false, reason: 'refresh-first', code: null })
    expect(grantsOf(rig, DEVICE)).toEqual([])
  })
})

describe('guest access: an expired guest unlocks', () => {
  async function expired() {
    const rig = makeRig()
    await rig.reconciler.create(input({ startsAt: T0 - MIN }))
    rig.lock.reachable = false
    rig.clock.now = T0 + 70 * MIN
    await rig.reconciler.reconcileAll()
    return rig
  }

  it('raises a security alert naming the device and the guest', async () => {
    const rig = await expired()
    await rig.reconciler.onLockOperation(DEVICE, unlockBy(3, T0 + 71 * MIN))
    expect(rig.raised).toHaveLength(1)
    expect(rig.raised[0]).toMatchObject({
      severity: 'critical',
      category: 'security',
      source: { type: 'device', id: String(DEVICE) },
    })
  })

  it('does not alert twice for the same operation', async () => {
    const rig = await expired()
    const op = unlockBy(3, T0 + 71 * MIN)
    await rig.reconciler.onLockOperation(DEVICE, op)
    await rig.reconciler.onLockOperation(DEVICE, op)
    expect(rig.raised).toHaveLength(1)
  })

  it('stays quiet for an unlock inside the window, by another user, or with no user', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input({ startsAt: T0 - MIN }))
    await rig.reconciler.onLockOperation(DEVICE, unlockBy(3, T0 + 30 * MIN))
    rig.clock.now = T0 + 80 * MIN
    await rig.reconciler.onLockOperation(DEVICE, unlockBy(1, T0 + 79 * MIN))
    await rig.reconciler.onLockOperation(DEVICE, unlockBy(null, T0 + 79 * MIN))
    expect(rig.raised).toEqual([])
  })

  it('stays quiet when the slot was reused by a grant that is live at that moment', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input({ startsAt: T0 - MIN, endsAt: T0 + 20 * MIN }))
    rig.clock.now = T0 + 30 * MIN
    await rig.reconciler.reconcileAll()
    // the slot is free again and the next guest takes it
    rig.lock.nextSlot = 3
    await rig.reconciler.create(input({ startsAt: T0 + 25 * MIN, endsAt: T0 + 90 * MIN }))
    await rig.reconciler.onLockOperation(DEVICE, unlockBy(3, T0 + 40 * MIN))
    expect(rig.raised).toEqual([])
  })
})
