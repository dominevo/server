import { describe, expect, it } from 'vitest'
import { tileIdentityOf, tileStateOf } from '../../tile/tile-identity.js'
import { tileLookOf } from '../../tile/tile-look.js'
import { DeviceRole, DeviceType } from '../../device-type.js'
import { resolveHeroLook } from '../hero-look.js'
import { buildHeroModel } from '../build-hero-model.js'
import { buildDraft, NOW } from './hero-test-kit.js'

const AQI = { 'air-quality-sensor': { aqi: 160, lastFetchedAt: 1 } }

describe('a hero adopts the tile look only for a reading of its own kind (planning#1417)', () => {
  it('an air-quality reading on a heat pump leaves the hero look untouched', () => {
    const d = buildDraft(DeviceType.HeatPump, ['air-quality-sensor'], AQI)
    expect(d.tileState?.kind).toBe('sensor-measurement')
    expect(tileIdentityOf(DeviceType.HeatPump, null).kind).toBe('heat-pump')
    expect(d.look).toEqual(resolveHeroLook(null, DeviceType.HeatPump, d.state, d.scene.mode))
  })

  it('the same reading on an air-quality sensor takes the tile look', () => {
    const d = buildHeroModel({
      device: {
        id: 7,
        type: DeviceType.Sensor,
        role: DeviceRole.AirQualitySensor,
        name: 'Dev',
        online: true,
      },
      caps: ['air-quality-sensor'],
      features: [],
      slices: AQI,
      now: NOW,
      remoteCommands: null,
      access: { canActuate: true },
    })
    const identity = tileIdentityOf(DeviceType.Sensor, DeviceRole.AirQualitySensor)
    const tile = tileLookOf(
      identity.kind,
      identity.role,
      tileStateOf(identity, d.state, d.tileState),
    )
    expect(tile).not.toBeNull()
    expect(d.look.tone).toBe(tile?.tone)
    expect(d.look.animation).toBe(tile?.animation)
    expect(d.look).not.toEqual(
      resolveHeroLook(DeviceRole.AirQualitySensor, DeviceType.Sensor, d.state, d.scene.mode),
    )
  })
})
