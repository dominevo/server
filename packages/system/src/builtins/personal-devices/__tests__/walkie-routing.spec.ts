import { describe, expect, it } from 'vitest'
import {
  type WalkieRoutingDevice,
  walkieEffectiveDnd,
  walkieRouteOf,
} from '../walkie/walkie-routing.js'

const DEVICES = new Map<number, WalkieRoutingDevice>([
  [1, { kind: 'phone', pairedWith: null }],
  [2, { kind: 'watch', pairedWith: 1 }],
  [3, { kind: 'watch', pairedWith: null }],
])
const lookup = (id: number) => DEVICES.get(id) ?? null

describe('walkieRouteOf', () => {
  it('a phone is reached through its own registration', () => {
    expect(walkieRouteOf(lookup, 1)).toEqual({ form: 'phone', registrationDeviceId: 1 })
  })
  it('a paired watch is reached through its phone registration, as a watch', () => {
    expect(walkieRouteOf(lookup, 2)).toEqual({ form: 'watch', registrationDeviceId: 1 })
  })
  it('an unpaired watch and an unknown device have no route', () => {
    expect(walkieRouteOf(lookup, 3)).toBeNull()
    expect(walkieRouteOf(lookup, 99)).toBeNull()
  })
})

describe('walkieEffectiveDnd', () => {
  function dnd(own: Record<number, boolean>) {
    return {
      isDnd: (id: number) => own[id] ?? false,
      hasOwn: (id: number) => id in own,
    }
  }
  it('a watch with no entry of its own follows its phone', () => {
    expect(walkieEffectiveDnd(lookup, dnd({ 1: true }), 2)).toBe(true)
    expect(walkieEffectiveDnd(lookup, dnd({}), 2)).toBe(false)
  })
  it('a watch that set its own keeps it, whatever the phone says', () => {
    expect(walkieEffectiveDnd(lookup, dnd({ 1: true, 2: false }), 2)).toBe(false)
    expect(walkieEffectiveDnd(lookup, dnd({ 1: false, 2: true }), 2)).toBe(true)
  })
  it('a phone and an unpaired watch read only their own', () => {
    expect(walkieEffectiveDnd(lookup, dnd({ 1: true }), 1)).toBe(true)
    expect(walkieEffectiveDnd(lookup, dnd({ 1: true }), 3)).toBe(false)
  })
})
