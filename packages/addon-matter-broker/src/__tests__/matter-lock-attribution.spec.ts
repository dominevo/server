/**
 * Who opened the lock (planning#1234): a LockOperation event becomes a principal on the
 * fire and a `lastOperation` on the lock slice. The name comes from the lock's own user
 * table, through the device's cache, and never delays the fire.
 */
import { DeviceType, EventCategory, type LockControlStatus } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import type { MatterEventReport } from '../matter-controller.js'
import { decodeMatterEvent, DoorLockEventId } from '../matter-event-decode.js'
import { matterCommands, matterNodes } from '../matter-gateway.js'
import { activeEndpoint, FIXTURE_DEVICE_ID, type DeviceFixture } from './matter-device-fixture.js'

const operation = (value: unknown, extra: Partial<MatterEventReport> = {}): MatterEventReport => ({
  nodeId: '1',
  endpointId: 1,
  clusterId: MatterClusterId.DoorLock,
  eventId: DoorLockEventId.LockOperation,
  eventNumber: null,
  timestampMs: null,
  value,
  ...extra,
})

const decodeOp = (value: unknown) =>
  decodeMatterEvent({
    clusterId: MatterClusterId.DoorLock,
    eventId: DoorLockEventId.LockOperation,
    value,
  })

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

const fires = (fx: DeviceFixture) =>
  fx.emitted.filter((e) => e.category === EventCategory.EventEmitted)

const lastFire = (fx: DeviceFixture) => {
  const data = fires(fx).at(-1)?.data
  return data === undefined ? undefined : JSON.parse(JSON.stringify(data))
}

async function slice(fx: DeviceFixture): Promise<LockControlStatus | undefined> {
  const provider = fx.providers.get('lock-control')
  if (provider === undefined || !('getStatus' in provider)) return undefined
  const getStatus = provider.getStatus
  if (typeof getStatus !== 'function') return undefined
  const status: LockControlStatus = await getStatus.call(provider, {
    deviceId: FIXTURE_DEVICE_ID,
  })
  return status
}

afterEach(() => {
  matterNodes.clear()
  matterCommands.clear()
})

describe('the principal of a lock operation', () => {
  it('names the user slot and the credential type, never the credential', () => {
    const decoded = decodeOp({
      lockOperationType: 1,
      operationSource: 3,
      userIndex: 3,
      credentials: [{ credentialType: 3, credentialIndex: 9 }],
      pinCode: '123456',
    })
    expect(decoded).toMatchObject({
      principal: {
        kind: 'lock-user',
        userRef: '3',
        method: 'fingerprint',
        source: 'credential:fingerprint',
      },
    })
    expect(JSON.stringify(decoded)).not.toContain('123456')
  })

  it('falls back to the operation source when no credential is named', () => {
    expect(decodeOp({ lockOperationType: 1, operationSource: 3, userIndex: 5 })).toMatchObject({
      principal: { userRef: '5', method: 'pin', source: 'operation:keypad' },
    })
    expect(decodeOp({ lockOperationType: 0, operationSource: 1, userIndex: null })).toMatchObject({
      principal: {
        userRef: null,
        method: 'manual',
        source: 'operation:manual',
      },
    })
    expect(decodeOp({ lockOperationType: 0, operationSource: 2 })).toMatchObject({
      principal: { userRef: null, method: 'remote' },
    })
    expect(decodeOp({ lockOperationType: 1, operationSource: 0 })).toMatchObject({
      principal: { method: 'unknown' },
    })
  })

  it('reads a LockUserChange as a cache invalidation, not as a dropped event', () => {
    const change = (userIndex: number) =>
      decodeMatterEvent({
        clusterId: MatterClusterId.DoorLock,
        eventId: DoorLockEventId.LockUserChange,
        value: { userIndex },
      })
    expect(change(4)).toEqual({ kind: 'user-change', userIndex: 4 })
    expect(change(0xfffe)).toEqual({ kind: 'user-change', userIndex: null })
  })
})

describe('on the device', () => {
  const lock = {
    type: DeviceType.Lock,
    capabilities: ['lock-control', 'event-emitter'],
  } as const

  /** A lock whose user table holds `users`; `lookups` counts the GetUser commands it served. */
  function wireLock(users: Record<number, string>, options: { fail?: boolean } = {}) {
    const lookups: number[] = []
    matterCommands.setDispatcher(async (_brokerId, invocation) => {
      if (invocation.commandName !== 'getUser') return undefined
      const userIndex = Number(invocation.args?.['userIndex'])
      lookups.push(userIndex)
      if (options.fail === true) throw new Error('node unreachable')
      return { userIndex, userName: users[userIndex] ?? null }
    })
    return lookups
  }

  const keypad = (userIndex: number) =>
    operation({ lockOperationType: 1, operationSource: 3, userIndex })

  it('fires at once with a null name on a miss, then names the user from the cache', async () => {
    const lookups = wireLock({ 3: 'Ada' })
    const fx = await activeEndpoint(lock)
    matterNodes.recordEvent('b1', keypad(3))
    // The first fire did not wait for the lookup.
    expect(lastFire(fx).principal).toEqual({
      kind: 'lock-user',
      userRef: '3',
      name: null,
      method: 'pin',
      source: 'operation:keypad',
    })
    await tick()
    matterNodes.recordEvent('b1', keypad(3))
    expect(lastFire(fx).principal.name).toBe('Ada')
    expect(lookups).toEqual([3])
  })

  it('asks the lock once for a user several fires in a row name', async () => {
    const lookups = wireLock({ 3: 'Ada' })
    const fx = await activeEndpoint(lock)
    matterNodes.recordEvent('b1', keypad(3))
    matterNodes.recordEvent('b1', keypad(3))
    matterNodes.recordEvent('b1', keypad(3))
    await tick()
    expect(lookups).toEqual([3])
    expect(fires(fx)).toHaveLength(3)
  })

  it('looks the user up again after a LockUserChange', async () => {
    const lookups = wireLock({ 3: 'Ada' })
    const fx = await activeEndpoint(lock)
    matterNodes.recordEvent('b1', keypad(3))
    await tick()
    matterNodes.recordEvent(
      'b1',
      operation({ userIndex: 3 }, { eventId: DoorLockEventId.LockUserChange }),
    )
    matterNodes.recordEvent('b1', keypad(3))
    expect(lastFire(fx).principal.name).toBeNull()
    await tick()
    expect(lookups).toEqual([3, 3])
  })

  it('keeps firing, warns with the device tag and does not retry when the lookup fails', async () => {
    const lookups = wireLock({}, { fail: true })
    const fx = await activeEndpoint(lock)
    matterNodes.recordEvent('b1', keypad(3))
    await tick()
    matterNodes.recordEvent('b1', keypad(3))
    await tick()
    expect(fires(fx)).toHaveLength(2)
    expect(lookups).toEqual([3])
    const warns = fx.logs.filter((l) => l.message.startsWith('Matter lock user name lookup failed'))
    expect(warns).toHaveLength(1)
    expect(warns[0]?.tags).toEqual({ deviceId: FIXTURE_DEVICE_ID })
    expect(JSON.stringify(fx.logs)).not.toContain('credential')
  })

  it('writes lastOperation on the lock slice from the same event', async () => {
    wireLock({ 3: 'Ada' })
    const fx = await activeEndpoint(lock)
    matterNodes.recordEvent('b1', keypad(3))
    const status = await slice(fx)
    expect(status?.lastOperation).toMatchObject({
      operation: 'unlock',
      principal: { userRef: '3', name: null, method: 'pin' },
    })
    expect(typeof status?.lastOperation?.at).toBe('number')
  })

  it('an alarm or a refusal is not an operation', async () => {
    wireLock({})
    const fx = await activeEndpoint(lock)
    matterNodes.recordEvent(
      'b1',
      operation({ alarmCode: 5 }, { eventId: DoorLockEventId.DoorLockAlarm }),
    )
    matterNodes.recordEvent(
      'b1',
      operation(
        { operationError: 1, operationSource: 3 },
        { eventId: DoorLockEventId.LockOperationError },
      ),
    )
    expect((await slice(fx))?.lastOperation).toBeUndefined()
  })
})
