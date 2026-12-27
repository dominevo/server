/**
 * What the lock's state says while a command runs. A Matter lock reports LockState only when it
 * CHANGES, so a command it has nothing to do for brings no report: its state must not be moved to
 * a word that only a report would end.
 */
import { DeviceType } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { MatterAttributeId } from '../matter-attr-decode.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import { matterCommands, matterNodes } from '../matter-gateway.js'
import { activeEndpoint, type DeviceFixture } from './matter-device-fixture.js'

afterEach(() => {
  matterNodes.clear()
})

const LOCKED = 1
const UNLOCKED = 2

function report(value: number): void {
  matterNodes.recordAttribute('b1', {
    nodeId: '1',
    endpointId: 1,
    clusterId: MatterClusterId.DoorLock,
    attributeId: MatterAttributeId.LockState,
    value,
  })
}

async function call(fx: DeviceFixture, method: string): Promise<unknown> {
  const fn: unknown = Reflect.get(fx.providers.get('lock-control') ?? {}, method)
  if (typeof fn !== 'function') throw new Error(`no ${method}`)
  return fn({})
}

const stateOf = async (fx: DeviceFixture): Promise<unknown> =>
  Reflect.get(Object(await call(fx, 'getStatus')), 'state')

/** A lock whose commands succeed, or fail with this text. */
async function lock(refuses?: string): Promise<{ fx: DeviceFixture; sent: string[] }> {
  const sent: string[] = []
  matterCommands.setDispatcher(async (_brokerId, invocation) => {
    sent.push(invocation.commandName)
    if (refuses !== undefined) throw new Error(refuses)
  })
  const fx = await activeEndpoint({
    type: DeviceType.Lock,
    capabilities: ['lock-control', 'event-emitter'],
  })
  return { fx, sent }
}

describe('the state while a command runs', () => {
  it.each([
    ['lock', LOCKED, 'lockDoor', 'locked'],
    ['unlock', UNLOCKED, 'unlockDoor', 'unlocked'],
    ['open', UNLOCKED, 'unlockDoor', 'unlocked'],
  ])('%s on a lock already there is sent, and leaves the state as reported', async (method, value, command, word) => {
    const { fx, sent } = await lock()
    report(value)
    await call(fx, method)
    expect(sent).toEqual([command])
    expect(await stateOf(fx)).toBe(word)
  })

  it.each([
    ['lock', UNLOCKED, 'locking', LOCKED, 'locked'],
    ['unlock', LOCKED, 'unlocking', UNLOCKED, 'unlocked'],
  ])('%s on a lock that has to move says so until the report', async (method, from, during, to, after) => {
    const { fx } = await lock()
    report(from)
    await call(fx, method)
    expect(await stateOf(fx)).toBe(during)
    report(to)
    expect(await stateOf(fx)).toBe(after)
  })

  it('a lock nobody has read yet is not taken as unlocked', async () => {
    const { fx } = await lock()
    await call(fx, 'unlock')
    expect(await stateOf(fx)).toBe('unlocking')
  })

  it.each([LOCKED, UNLOCKED])('a refused command leaves the state as it was (%i)', async (from) => {
    const { fx } = await lock('refused')
    report(from)
    const before = await stateOf(fx)
    await expect(call(fx, 'lock')).rejects.toThrow('refused')
    expect(await stateOf(fx)).toBe(before)
  })
})
