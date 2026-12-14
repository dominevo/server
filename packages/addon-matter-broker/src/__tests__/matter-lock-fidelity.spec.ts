/**
 * Lock state fidelity: NotFullyLocked is not a jam (the DoorLockAlarm /
 * DoorState signals are), a jam outlives a NotFullyLocked report until a
 * definite LockState, and door faults carried only by the DoorState attribute
 * fire once per transition.
 */
import { DeviceType, EventCategory } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MatterAttributeId } from '../matter-attr-decode.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import { DoorLockEventId } from '../matter-event-decode.js'
import { matterNodes } from '../matter-gateway.js'
import { activeEndpoint } from './matter-device-fixture.js'

afterEach(() => {
  matterNodes.clear()
})

const lockOnly = {
  type: DeviceType.Lock,
  capabilities: ['lock-control', 'event-emitter'],
} as const

function report(attributeId: number, value: unknown): void {
  matterNodes.recordAttribute('b1', {
    nodeId: '1',
    endpointId: 1,
    clusterId: MatterClusterId.DoorLock,
    attributeId,
    value,
  })
}

function alarm(code: number): void {
  matterNodes.recordEvent('b1', {
    nodeId: '1',
    endpointId: 1,
    clusterId: MatterClusterId.DoorLock,
    eventId: DoorLockEventId.DoorLockAlarm,
    eventNumber: null,
    timestampMs: null,
    value: { alarmCode: code },
  })
}

async function stateOf(providers: Map<string, object>, cap: string): Promise<unknown> {
  const fn: unknown = Reflect.get(providers.get(cap) ?? {}, 'getStatus')
  if (typeof fn !== 'function') throw new Error(`no getStatus on ${cap}`)
  const status: unknown = await fn()
  return Reflect.get(Object(status), 'state')
}

const fireTypes = (fx: { emitted: readonly { category: string; data: unknown }[] }) =>
  fx.emitted
    .filter((e) => e.category === EventCategory.EventEmitted)
    .map((e) => JSON.stringify(e.data))

describe('NotFullyLocked', () => {
  it('reads as unlocked and logs once per transition with the deviceId tag', async () => {
    const fx = await activeEndpoint(lockOnly)
    report(MatterAttributeId.LockState, 0)
    report(MatterAttributeId.LockState, 0)
    expect(await stateOf(fx.providers, 'lock-control')).toBe('unlocked')
    const lines = fx.logs.filter((l) => l.message === 'Matter lock not fully locked')
    expect(lines).toHaveLength(1)
    expect(lines[0]?.tags).toEqual({ deviceId: 42 })
    report(MatterAttributeId.LockState, 1)
    report(MatterAttributeId.LockState, 0)
    expect(fx.logs.filter((l) => l.message === 'Matter lock not fully locked')).toHaveLength(2)
  })
})

describe('jam from the alarm', () => {
  it('a LockJammed alarm sets jammed, NotFullyLocked keeps it, Locked clears it', async () => {
    const fx = await activeEndpoint(lockOnly)
    report(MatterAttributeId.LockState, 1)
    alarm(0)
    expect(await stateOf(fx.providers, 'lock-control')).toBe('jammed')
    report(MatterAttributeId.LockState, 0)
    expect(await stateOf(fx.providers, 'lock-control')).toBe('jammed')
    report(MatterAttributeId.LockState, 1)
    expect(await stateOf(fx.providers, 'lock-control')).toBe('locked')
    report(MatterAttributeId.LockState, 0)
    expect(await stateOf(fx.providers, 'lock-control')).toBe('unlocked')
  })
})

describe('DoorState attribute faults', () => {
  it('ajar fires once per transition; open and closed fire nothing from the attribute', async () => {
    const fx = await activeEndpoint({
      type: DeviceType.Lock,
      capabilities: ['lock-control', 'event-emitter', 'contact'],
    })
    report(MatterAttributeId.DoorState, 5)
    report(MatterAttributeId.DoorState, 5)
    report(MatterAttributeId.DoorState, 0)
    report(MatterAttributeId.DoorState, 1)
    expect(fireTypes(fx)).toHaveLength(1)
    expect(fireTypes(fx)[0]).toContain('door-ajar')
    report(MatterAttributeId.DoorState, 3)
    expect(fireTypes(fx)).toHaveLength(2)
    expect(fireTypes(fx)[1]).toContain('door-forced-open')
  })

  it('DoorJammed fires and latches the jam', async () => {
    const fx = await activeEndpoint(lockOnly)
    report(MatterAttributeId.DoorState, 2)
    expect(fireTypes(fx)[0]).toContain('door-jammed')
    expect(await stateOf(fx.providers, 'lock-control')).toBe('jammed')
  })
})

describe('guards', () => {
  it('an endpoint without event-emitter fires nothing for a DoorState fault', async () => {
    const fx = await activeEndpoint({ type: DeviceType.Lock, capabilities: ['lock-control'] })
    report(MatterAttributeId.DoorState, 5)
    expect(fireTypes(fx)).toHaveLength(0)
    expect(fx.providers.has('event-emitter')).toBe(false)
  })

  it('a LockJammed alarm older than the replay window does not latch', async () => {
    const fx = await activeEndpoint(lockOnly)
    report(MatterAttributeId.LockState, 1)
    matterNodes.recordEvent('b1', {
      nodeId: '1',
      endpointId: 1,
      clusterId: MatterClusterId.DoorLock,
      eventId: DoorLockEventId.DoorLockAlarm,
      eventNumber: null,
      timestampMs: Date.now() - 60 * 60_000,
      value: { alarmCode: 0 },
    })
    expect(await stateOf(fx.providers, 'lock-control')).toBe('locked')
  })

  it('a replayed DoorState fault fires nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(1_000_000)
      report(MatterAttributeId.DoorState, 5)
      report(MatterAttributeId.DoorState, 2)
      vi.setSystemTime(9_000_000)
      const fx = await activeEndpoint(lockOnly)
      expect(fireTypes(fx)).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
