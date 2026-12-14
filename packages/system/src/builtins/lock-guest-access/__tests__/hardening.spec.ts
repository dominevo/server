import { describe, expect, it } from 'vitest'
import { grantsOf, makeRig, MIN, PIN, T0, unlockBy } from './rig.js'

const DAY = 24 * 60 * MIN
const input = (deviceId: number, over: { startsAt?: number; endsAt?: number } = {}) => ({
  deviceId,
  name: 'Guest',
  pin: PIN,
  startsAt: T0 - MIN,
  endsAt: T0 + 60 * MIN,
  ...over,
})

describe('a pass survives one broken device', () => {
  it('a store failure for one lock does not stop the others being revoked', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input(7))
    await rig.reconciler.create(input(9))
    rig.failLoad.add(7)
    rig.clock.now = T0 + 61 * MIN
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, 9)).toMatchObject([{ state: 'revoked' }])
    const logged = rig.log.lines.filter(
      (l) => l.level === 'error' && JSON.stringify(l.tags) === JSON.stringify({ deviceId: 7 }),
    )
    expect(logged.length).toBeGreaterThan(0)
  })
})

describe('an unreadable grant is never lost', () => {
  it('is kept verbatim across a save, and alerts once per device', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input(7))
    const junk = { grantId: 'x', endsAt: 'tomorrow' }
    rig.stored.set(7, [...grantsOf(rig, 7), junk])
    rig.clock.now = T0 + 61 * MIN
    await rig.reconciler.reconcileAll()
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, 7)).toContainEqual(junk)
    expect(grantsOf(rig, 7)).toContainEqual(expect.objectContaining({ state: 'revoked' }))
    const unreadable = rig.raised.filter((a) => a.source?.id === '7' && a.severity === 'error')
    expect(unreadable).toHaveLength(1)
  })
})

describe('a refusal that no retry cured yet keeps being retried past the end', () => {
  it('a failed revoke is retried every 15 minutes and cleared once it works', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input(7))
    rig.lock.queued.set('setUserEnabled', [{ ok: false, reason: 'read-only', code: null }])
    rig.clock.now = T0 + 61 * MIN
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, 7)).toMatchObject([{ state: 'failed' }])
    expect(rig.raised).toHaveLength(1)
    expect(rig.raised[0]?.message).toContain('could not be removed')

    const calls = rig.lock.calls.length
    rig.clock.now += 5 * MIN
    await rig.reconciler.reconcileAll()
    expect(rig.lock.calls.length).toBe(calls)

    rig.clock.now += 11 * MIN
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, 7)).toMatchObject([{ state: 'revoked' }])
    expect(rig.cleared).toContain(rig.raised[0]?.id)
    expect(rig.raised).toHaveLength(1)
  })
})

describe('a refusal to ENABLE has its own words', () => {
  it('says the PIN will not work, not that the guest ended', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input(7, { startsAt: T0 + 5 * MIN }))
    rig.lock.queued.set('setUserEnabled', [{ ok: false, reason: 'read-only', code: null }])
    rig.clock.now = T0 + 5 * MIN
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, 7)).toMatchObject([{ state: 'failed' }])
    expect(rig.raised).toHaveLength(1)
    expect(rig.raised[0]?.message).toContain('will not work')
    expect(rig.raised[0]?.message).not.toContain('ended')
  })
})

describe('create: the store and the slot', () => {
  it('a save failure after createUser removes the user again', async () => {
    const rig = makeRig()
    rig.failSave.add(7)
    const res = await rig.reconciler.create(input(7))
    expect(res.ok).toBe(false)
    expect(rig.lock.users.size).toBe(0)
    expect(JSON.stringify(rig.log.lines)).not.toContain(PIN)
  })

  it('a createUser that throws warns that a slot may be orphaned', async () => {
    const rig = makeRig()
    rig.lock.queued.set('createUser', ['throw'])
    await rig.reconciler.create(input(7))
    const warn = rig.log.lines.find((l) => l.level === 'warn' && /orphan/.test(l.msg))
    expect(warn?.tags).toEqual({ deviceId: 7 })
  })
})

describe('an expired-guest unlock when the store cannot answer', () => {
  it('still raises the alert, saying it could not verify', async () => {
    const rig = makeRig()
    rig.failLoad.add(7)
    await rig.reconciler.onLockOperation(7, unlockBy(3, T0 + 5 * MIN))
    expect(rig.raised).toHaveLength(1)
    expect(rig.raised[0]?.message).toContain('could not verify')
  })

  it('a failed raise is retried on the next delivery of the same operation', async () => {
    const rig = makeRig()
    rig.failLoad.add(7)
    rig.raiseFails.count = 1
    const op = unlockBy(3, T0 + 5 * MIN)
    await rig.reconciler.onLockOperation(7, op)
    expect(rig.raised).toHaveLength(0)
    await rig.reconciler.onLockOperation(7, op)
    expect(rig.raised).toHaveLength(1)
  })
})

describe('old revoked grants are pruned', () => {
  it('drops a revoked grant 30 days after its end and keeps a younger one', async () => {
    const rig = makeRig()
    await rig.reconciler.create(input(7))
    await rig.reconciler.create(input(7, { endsAt: T0 + 40 * DAY }))
    rig.clock.now = T0 + 2 * MIN
    await rig.reconciler.revoke((await rig.reconciler.list(7))[0]?.grantId ?? '')
    await rig.reconciler.revoke((await rig.reconciler.list(7))[1]?.grantId ?? '')
    rig.clock.now = T0 + 29 * DAY
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, 7)).toHaveLength(2)
    rig.clock.now = T0 + 61 * MIN + 31 * DAY
    await rig.reconciler.reconcileAll()
    expect(grantsOf(rig, 7)).toHaveLength(1)
  })
})
