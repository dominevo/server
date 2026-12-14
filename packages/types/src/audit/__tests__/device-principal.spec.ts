import { describe, expect, it } from 'vitest'
import { DevicePrincipalSchema } from '../device-principal.js'
import {
  DeviceEventFireSchema,
  TransitionActorSchema,
  TransitionFireSchema,
} from '../device-transition.js'
import { EventFireSchema } from '../../capabilities/event-emitter.cap.js'
import { LockControlStatusSchema } from '../../capabilities/lock-control.cap.js'

const principal = {
  kind: 'lock-user',
  userRef: '3',
  name: 'Ada',
  method: 'pin',
  source: 'credential:pin',
} as const

describe('device principal', () => {
  it('carries a lock user and rejects an unknown method', () => {
    expect(DevicePrincipalSchema.parse(principal)).toEqual(principal)
    expect(DevicePrincipalSchema.safeParse({ ...principal, method: 'telepathy' }).success).toBe(
      false,
    )
  })

  it('rides the event fire, the ledger row, the transition fire and the device actor', () => {
    const fire = {
      deviceId: 1,
      eventType: 'unlocked',
      data: null,
      timestamp: 1,
      seq: 1,
    }
    expect(EventFireSchema.parse({ ...fire, principal }).principal).toEqual(principal)
    const row = {
      id: 'f',
      deviceId: 1,
      eventType: 'unlocked',
      at: 1,
      lastAt: 1,
      count: 1,
    }
    expect(DeviceEventFireSchema.parse({ ...row, principal }).principal).toEqual(principal)
    expect(
      TransitionFireSchema.parse({
        eventType: 'unlocked',
        lastAt: 1,
        count: 1,
        principal,
      }).principal,
    ).toEqual(principal)
    expect(TransitionActorSchema.parse({ kind: 'device', principal })).toEqual({
      kind: 'device',
      principal,
    })
  })

  it('still parses rows persisted before the field existed', () => {
    const old = {
      deviceId: 1,
      eventType: 'unlocked',
      data: null,
      timestamp: 1,
      seq: 1,
    }
    expect(EventFireSchema.parse(old).principal).toBeUndefined()
    expect(
      DeviceEventFireSchema.parse({
        id: 'f',
        deviceId: 1,
        eventType: 'x',
        at: 1,
        lastAt: 1,
        count: 1,
      }).principal,
    ).toBeUndefined()
    expect(TransitionActorSchema.parse({ kind: 'device' })).toEqual({
      kind: 'device',
    })
  })

  it('lock slice: lastOperation is optional and nullable', () => {
    const slice = { state: 'locked', lastChangedAt: 1 }
    expect(LockControlStatusSchema.parse(slice).lastOperation).toBeUndefined()
    expect(
      LockControlStatusSchema.parse({ ...slice, lastOperation: null }).lastOperation,
    ).toBeNull()
    const withOp = {
      ...slice,
      lastOperation: { operation: 'unlock', at: 2, principal },
    }
    expect(LockControlStatusSchema.parse(withOp).lastOperation?.principal?.name).toBe('Ada')
  })
})
