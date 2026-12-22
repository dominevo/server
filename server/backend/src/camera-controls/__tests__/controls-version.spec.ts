/**
 * The controls version a notification carries (planning#1438) is the STATE-FREE shape of the
 * list: it moves when a target id, a name, an icon, a guard, an input or the ORDER moves, and
 * never with what a device is doing.
 *
 * The order is part of the structure (planning#1461): the operator orders the linked devices and
 * the phone draws and caches the chips in the order it is told.
 *
 * Disarm: hash `state` or `control` into the shape and the "stable" cases fail; leave a target
 * id or the camera id out and the "moves" cases fail.
 */
import type { CameraControlDeviceEntry, CameraControlEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { CONTROLS_VERSION_LENGTH, controlsVersionOf } from '../controls-version.js'

const lock: CameraControlDeviceEntry = {
  kind: 'device',
  deviceId: 30,
  name: 'Front door',
  family: 'lock',
  ik: 'lock',
  state: { known: true, value: 'locked' },
  control: { kind: 'lock', actionId: 'unlock', label: 'Unlock' },
  confirm: true,
  guarded: true,
}

const action: CameraControlEntry = {
  kind: 'action',
  actionId: 'a-light',
  name: 'Porch light',
  needsInput: false,
}

describe('controlsVersionOf', () => {
  it('is a short url-safe token', () => {
    const v = controlsVersionOf(10, [lock, action])
    expect(v).toHaveLength(CONTROLS_VERSION_LENGTH)
    expect(v).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('stays put while the world changes: state flipping, control unknown', () => {
    const base = controlsVersionOf(10, [lock, action])
    const unlocked: CameraControlDeviceEntry = {
      ...lock,
      state: { known: true, value: 'unlocked' },
      control: { kind: 'lock', actionId: 'lock', label: 'Lock' },
    }
    const unknown: CameraControlDeviceEntry = { ...lock, state: { known: false }, control: null }
    expect(controlsVersionOf(10, [unlocked, action])).toBe(base)
    expect(controlsVersionOf(10, [unknown, action])).toBe(base)
  })

  it('moves when the order moves: the phone draws the list in that order (planning#1461)', () => {
    const base = controlsVersionOf(10, [lock, action])
    expect(controlsVersionOf(10, [action, lock])).not.toBe(base)
  })

  it('is one value for one list, read twice', () => {
    expect(controlsVersionOf(10, [lock, action])).toBe(controlsVersionOf(10, [lock, action]))
  })

  it('moves when a target id changes', () => {
    const base = controlsVersionOf(10, [lock, action])
    expect(controlsVersionOf(10, [{ ...lock, deviceId: 31 }, action])).not.toBe(base)
    expect(controlsVersionOf(10, [lock, { ...action, actionId: 'a-other' }])).not.toBe(base)
    expect(controlsVersionOf(11, [lock, action])).not.toBe(base)
  })

  it('moves when what the phone draws changes: name, icon, guard, confirm, input, membership', () => {
    const base = controlsVersionOf(10, [lock, action])
    expect(controlsVersionOf(10, [{ ...lock, name: 'Back door' }, action])).not.toBe(base)
    expect(controlsVersionOf(10, [{ ...lock, ik: 'plug' }, action])).not.toBe(base)
    expect(controlsVersionOf(10, [{ ...lock, guarded: false }, action])).not.toBe(base)
    expect(controlsVersionOf(10, [{ ...lock, confirm: false }, action])).not.toBe(base)
    expect(controlsVersionOf(10, [lock, { ...action, needsInput: true }])).not.toBe(base)
    expect(controlsVersionOf(10, [lock])).not.toBe(base)
    expect(controlsVersionOf(10, [])).not.toBe(base)
  })
})
