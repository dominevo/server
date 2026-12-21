import { describe, expect, it } from 'vitest'
import { DeviceRole, DeviceType } from '../../device-type.js'
import { HERO_STATES } from '../../hero/hero-state.js'
import { SENSOR_IDENTITY, tileIdentityOf, tileStateOf } from '../tile-identity.js'
import { TILE_KINDS, TILE_ROLE_STATES } from '../tile-vocabulary.js'

const DEVICE_TYPES = Object.values(DeviceType)
const SENSOR_ROLES = Object.values(DeviceRole).filter(
  (r) => r.endsWith('-sensor') || r === DeviceRole.AmbientMonitor,
)

describe('every device type has a tile of its own (planning#1417)', () => {
  it.each(DEVICE_TYPES.filter((t) => t !== DeviceType.Generic))('%s is not generic', (type) => {
    expect(tileIdentityOf(type, null).kind).not.toBe('generic')
  })

  it('Generic is the only type that stays generic', () => {
    expect(tileIdentityOf(DeviceType.Generic, null)).toEqual({ kind: 'generic', role: 'generic' })
    expect(tileIdentityOf('a-type-from-the-future', null).kind).toBe('generic')
  })

  it('every identity names a kind and a role of the vocabulary', () => {
    for (const type of DEVICE_TYPES) {
      const id = tileIdentityOf(type, null)
      expect(TILE_KINDS, type).toContain(id.kind)
      expect(Object.keys(TILE_ROLE_STATES[id.kind]), type).toContain(id.role)
    }
  })

  it('a role still moves a device off its type', () => {
    expect(tileIdentityOf(DeviceType.Switch, DeviceRole.SwitchLight).kind).toBe('light')
    expect(tileIdentityOf(DeviceType.Switch, DeviceRole.SwitchFan).kind).toBe('fan')
    expect(tileIdentityOf(DeviceType.Switch, DeviceRole.Siren).kind).toBe('siren')
    expect(tileIdentityOf(DeviceType.Switch, DeviceRole.SwitchHeater).kind).toBe('heater')
    expect(tileIdentityOf(DeviceType.WaterHeater, null).kind).toBe('water-heater')
  })

  it('the flavours of one kind are roles', () => {
    expect(tileIdentityOf(DeviceType.PersonalDevice, null)).toEqual({
      kind: 'presence',
      role: 'phone',
    })
    expect(tileIdentityOf(DeviceType.Presence, null)).toEqual({ kind: 'presence', role: 'person' })
    expect(tileIdentityOf(DeviceType.WeatherStation, null)).toEqual({
      kind: 'weather',
      role: 'station',
    })
    expect(tileIdentityOf(DeviceType.Dryer, null)).toEqual({ kind: 'appliance', role: 'dryer' })
    expect(tileIdentityOf(DeviceType.Control, DeviceRole.SelectControl).role).toBe('select')
  })
})

describe('every sensor role has a specific tile role', () => {
  it('the table covers exactly the sensor roles', () => {
    expect(Object.keys(SENSOR_IDENTITY).sort()).toEqual([...SENSOR_ROLES].sort())
  })

  it.each(SENSOR_ROLES)('%s', (role) => {
    const id = tileIdentityOf(DeviceType.Sensor, role)
    expect(['sensor-binary', 'sensor-measurement']).toContain(id.kind)
    expect(Object.keys(TILE_ROLE_STATES[id.kind])).toContain(id.role)
  })

  it('motion and presence-style sensors share one tile', () => {
    expect(tileIdentityOf(DeviceType.Sensor, DeviceRole.MotionSensor)).toEqual(
      tileIdentityOf(DeviceType.Sensor, DeviceRole.PirSensor),
    )
  })

  it('a sensor with no role is still a reading', () => {
    expect(tileIdentityOf(DeviceType.Sensor, null).kind).toBe('sensor-measurement')
  })
})

describe('a state is never one the role does not have', () => {
  it('every kind, role and hero state reads as a state of that role', () => {
    for (const type of DEVICE_TYPES) {
      const id = tileIdentityOf(type, null)
      for (const hero of HERO_STATES) {
        const state = tileStateOf(id, hero, undefined)
        const states: readonly string[] =
          Object.entries(TILE_ROLE_STATES[id.kind]).find(([r]) => r === id.role)?.[1] ?? []
        expect(states, `${type} ${hero}`).toContain(state)
      }
    }
  })

  it('a reading the role does not have falls back to the hero', () => {
    const humidity = tileIdentityOf(DeviceType.Sensor, DeviceRole.HumiditySensor)
    expect(tileStateOf(humidity, 'on', { kind: 'sensor-measurement', state: 'high' })).toBe(
      'normal',
    )
  })

  it('an offline gateway is offline, an online one with no reading is online', () => {
    const id = tileIdentityOf(DeviceType.Gateway, null)
    expect(tileStateOf(id, 'offline', undefined)).toBe('offline')
    expect(tileStateOf(id, 'unknown', undefined)).toBe('online')
  })
})
