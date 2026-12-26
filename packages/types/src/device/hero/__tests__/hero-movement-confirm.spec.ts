/**
 * A garage, a gate and a door ask before they move, and the hero says so (planning#1422): a surface
 * reads the question from the model instead of keeping its own list of roles.
 */
import { describe, expect, it } from 'vitest'
import { DeviceFeature, DeviceRole, DeviceType } from '../../device-type.js'
import { resolveControlCall } from '../../tile/tile-sources.js'
import { buildHeroModel } from '../build-hero-model.js'
import { actionsOf, NOW, rowOf, wire } from './hero-test-kit.js'

const draftOf = (role: string | null, slice: object | null) =>
  buildHeroModel({
    device: { id: 7, type: DeviceType.Cover, role, name: 'Dev', online: true },
    caps: ['cover'],
    features: [
      DeviceFeature.CoverPositionable,
      DeviceFeature.CoverStoppable,
      DeviceFeature.CoverTilt,
    ],
    slices: slice === null ? {} : { cover: slice },
    now: NOW,
    remoteCommands: null,
    access: { canActuate: true },
  })
const half = { state: 'open', position: 60, tiltPosition: 30, lastChangedAt: 0 }
const confirmsOf = (role: string | null, slice: object | null) =>
  Object.fromEntries(
    actionsOf(rowOf(wire(draftOf(role, slice)), 'cover').controls).map((a) => [
      a.call.method,
      a.confirm,
    ]),
  )
const slidersOf = (role: string | null) =>
  rowOf(wire(draftOf(role, half)), 'cover').controls.flatMap((c) =>
    c.kind === 'slider' ? [[c.id, c.confirm]] : [],
  )

const ASKS = [DeviceRole.CoverGarage, DeviceRole.CoverGate, DeviceRole.CoverDoor]
const RUNS = [null, DeviceRole.CoverShutter, DeviceRole.CoverBlind, DeviceRole.CoverWindow]

describe('a movement that needs a confirmation', () => {
  it.each(ASKS)('%s: open, close and every slider ask; stop never does', (role) => {
    expect(confirmsOf(role, half)).toEqual({ open: 'press', stop: null, close: 'press' })
    expect(slidersOf(role)).toEqual([
      ['cover.position', 'press'],
      ['cover.tilt', 'press'],
    ])
  })
  it.each(ASKS)('%s: a state nobody has read asks too', (role) => {
    expect(confirmsOf(role, null)).toMatchObject({ open: 'press', close: 'press' })
  })
  it.each(RUNS)('a %s cover moves without a question', (role) => {
    expect(confirmsOf(role, half)).toEqual({ open: null, stop: null, close: null })
    expect(slidersOf(role)).toEqual([
      ['cover.position', undefined],
      ['cover.tilt', undefined],
    ])
  })
  it('the call a control resolves to carries the same question', () => {
    const door = draftOf(DeviceRole.CoverDoor, half)
    expect(resolveControlCall(door, 'cover.position', 20)).toMatchObject({
      ok: true,
      confirm: 'press',
    })
    expect(resolveControlCall(door, 'cover.open', undefined)).toMatchObject({ confirm: 'press' })
    const shutter = draftOf(DeviceRole.CoverShutter, half)
    expect(resolveControlCall(shutter, 'cover.position', 20)).toMatchObject({ confirm: null })
  })
})
