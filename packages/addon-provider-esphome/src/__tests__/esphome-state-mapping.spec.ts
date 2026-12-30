import { DeviceType } from '@dominevo/types'
import type { Entity, TelemetryEvent } from 'esphome-client'
import { afterEach, describe, expect, it } from 'vitest'
import { EspActuatorDevice } from '../devices/esp-actuator-device.js'
import { createStateMapper, toEspEntity, unmappedControlsOf } from '../esphome-client-link.js'
import { espLinkHub } from '../esphome-link-hub.js'
import { captureLogger, makeCtx, type LogLine } from './fake-ctx.js'
import { FakeLink, entity } from './fake-link.js'

const BROKER = 'board-a'

const ENTITIES: readonly Entity[] = [
  { type: 'switch', key: 11, name: 'Doorbell Bussano', objectId: 'doorbell_bussano' },
  { type: 'binary_sensor', key: 12, name: 'Door', objectId: 'door' },
  { type: 'cover', key: 13, name: 'Shutter', objectId: 'shutter' },
  { type: 'sensor', key: 14, name: 'Temp', objectId: 'temp' },
]

function mapperWith(lines: LogLine[] = []) {
  return createStateMapper(ENTITIES, captureLogger(lines))
}

describe('state mapping by key', () => {
  it('maps a real-shaped event (entity is the display NAME) to the addon id', () => {
    const mapper = mapperWith()
    const sw: TelemetryEvent = {
      entity: 'Doorbell Bussano',
      key: 11,
      type: 'switch',
      state: true,
    }
    expect(mapper.map(sw)).toEqual({ type: 'switch', id: 'switch-doorbell_bussano', state: true })
    const bin: TelemetryEvent = { entity: 'Door', key: 12, type: 'binary_sensor', state: true }
    expect(mapper.map(bin)).toEqual({
      type: 'binary_sensor',
      id: 'binary_sensor-door',
      state: true,
    })
    const cov: TelemetryEvent = { entity: 'Shutter', key: 13, type: 'cover', position: 0.5 }
    expect(mapper.map(cov)).toMatchObject({ type: 'cover', id: 'cover-shutter', position: 0.5 })
    const sen: TelemetryEvent = { entity: 'Temp', key: 14, type: 'sensor', state: 21.5 }
    expect(mapper.map(sen)).toEqual({ type: 'sensor', id: 'sensor-temp', state: 21.5 })
  })

  it('drops an unlisted key and logs it once', () => {
    const lines: LogLine[] = []
    const mapper = mapperWith(lines)
    const ghost: TelemetryEvent = { entity: 'Ghost', key: 99, type: 'switch', state: true }
    expect(mapper.map(ghost)).toBeNull()
    expect(mapper.map(ghost)).toBeNull()
    expect(lines).toHaveLength(1)
    expect(lines[0]?.message).toMatch(/never listed/)
  })

  it('drops a key whose type disagrees with discovery', () => {
    const wrong: TelemetryEvent = { entity: 'Door', key: 11, type: 'sensor', state: 1 }
    expect(mapperWith().map(wrong)).toBeNull()
  })
})

describe('a real-shaped state reaches the child device', () => {
  afterEach(() => espLinkHub.clear())

  function relay(lines: LogLine[] = []): EspActuatorDevice {
    const { ctx } = makeCtx(
      {
        brokerId: BROKER,
        kind: 'switch',
        entityId: 'switch-doorbell_bussano',
      },
      { type: DeviceType.Switch, logs: lines },
    )
    return new EspActuatorDevice(ctx)
  }
  const on = (dev: EspActuatorDevice): boolean | undefined =>
    dev.runtimeState.getCapState<{ on: boolean }>('switch')?.on

  it('live push and connect-time snapshot both flip the switch', () => {
    const mapper = mapperWith()
    const event: TelemetryEvent = {
      entity: 'Doorbell Bussano',
      key: 11,
      type: 'switch',
      state: true,
    }
    const seeded = mapper.map(event)
    if (seeded === null) throw new Error('unmapped')
    const link = new FakeLink([entity({ id: 'switch-doorbell_bussano', type: 'switch' })], [seeded])
    espLinkHub.attach(BROKER, link)
    const dev = relay()
    expect(on(dev)).toBe(true)

    const off = mapper.map({ ...event, state: false })
    if (off === null) throw new Error('unmapped')
    link.push(off)
    expect(on(dev)).toBe(false)
  })

  it('logs once, with the deviceId, a state for an id the device does not own', () => {
    const lines: LogLine[] = []
    const link = new FakeLink([entity({ id: 'switch-doorbell_bussano', type: 'switch' })])
    espLinkHub.attach(BROKER, link)
    relay(lines)
    link.push({ type: 'switch', id: 'switch-other', state: true })
    link.push({ type: 'switch', id: 'switch-other', state: false })
    const dropped = lines.filter((l) => l.message.includes('does not own'))
    expect(dropped).toHaveLength(1)
  })
})

describe('what the adapter says about the entities it reads', () => {
  it('names the kinds it cannot show, once each; settings and hidden entities are not among them', () => {
    const listed: Entity[] = [
      { type: 'switch', key: 1, name: 'Relay', objectId: 'relay' },
      { type: 'climate', key: 2, name: 'Heat', objectId: 'heat' },
      { type: 'climate', key: 3, name: 'Cool', objectId: 'cool' },
      { type: 'lock', key: 4, name: 'Latch', objectId: 'latch' },
      { type: 'text', key: 5, name: 'Label', objectId: 'label' },
      { type: 'update', key: 6, name: 'Firmware', objectId: 'firmware' },
      { type: 'siren', key: 7, name: 'Beeper', objectId: 'beeper', entityCategory: 1 },
      { type: 'fan', key: 8, name: 'Fan', objectId: 'fan', disabledByDefault: true },
    ]
    expect(unmappedControlsOf(listed)).toEqual(['climate', 'lock'])
  })

  it('knows an entity of a sub-device; the board itself is device 0', () => {
    const relay: Entity = { type: 'switch', key: 1, name: 'Relay', objectId: 'relay' }
    expect(toEspEntity(relay)?.onSubDevice).toBe(false)
    expect(toEspEntity({ ...relay, deviceId: 0 })?.onSubDevice).toBe(false)
    expect(toEspEntity({ ...relay, deviceId: 5 })?.onSubDevice).toBe(true)
  })
})
