/** The forms an ESPHome board can take, and the one it takes by itself (planning#1462). */
import {
  type CoverStatus,
  DeviceRole,
  DeviceType,
  type IDevice,
  type DeviceConstructor,
  type SwitchStatus,
} from '@dominevo/types'
import type { Entity } from 'esphome-client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ESPHomeProviderAddon } from '../addon.js'
import { EspContainerDevice } from '../devices/esp-container-device.js'
import { BOARD_STABLE_ID, BoardWorld, decoded } from './board-world.js'

const RELAY: Entity = { type: 'switch', key: 11, name: 'Relay', objectId: 'relay' }
const SECOND: Entity = { type: 'switch', key: 12, name: 'Pump', objectId: 'pump' }
const LAMP: Entity = { type: 'light', key: 13, name: 'Lamp', objectId: 'lamp' }
const SHUTTER: Entity = {
  type: 'cover',
  key: 14,
  name: 'Shutter',
  objectId: 'shutter',
  supportsPosition: true,
  supportsStop: true,
}
const GARAGE: Entity = {
  type: 'cover',
  key: 15,
  name: 'Big door',
  objectId: 'big_door',
  deviceClass: 'garage',
}
/** What a relay board usually lists beside its relay. */
const REST: readonly Entity[] = [
  { type: 'switch', key: 21, name: 'Status LED', objectId: 'status_led', entityCategory: 1 },
  { type: 'sensor', key: 22, name: 'Temp', objectId: 'temp', deviceClass: 'temperature' },
  { type: 'sensor', key: 23, name: 'Power', objectId: 'power', deviceClass: 'power' },
  { type: 'binary_sensor', key: 24, name: 'Door', objectId: 'door', deviceClass: 'door' },
  { type: 'button', key: 25, name: 'Restart', objectId: 'restart' },
  { type: 'number', key: 26, name: 'Delay', objectId: 'delay' },
  { type: 'select', key: 27, name: 'Mode', objectId: 'mode' },
]
const REST_KEYS = [
  'switch-status_led',
  'power-meter',
  'sensor-temp',
  'binary_sensor-door',
  'button-restart',
  'number-delay',
  'select-mode',
]
const IR_SERVICE = {
  name: 'send_raw',
  key: 1,
  args: [{ name: 'command', type: 'int[]' as const }],
}

let world: BoardWorld

beforeEach(() => {
  world = new BoardWorld()
})
afterEach(() => world.stop())

async function board(
  entities: readonly Entity[],
  options: Parameters<BoardWorld['connect']>[1] = {},
): Promise<BoardWorld> {
  await world.connect(decoded(entities), options)
  await world.register()
  return world
}

interface SwitchProvider {
  setState(input: { on: boolean }): Promise<unknown>
}
const isSwitch = (value: unknown): value is SwitchProvider =>
  typeof value === 'object' && value !== null && 'setState' in value
function switchOf(w: BoardWorld): SwitchProvider {
  const provider = w.providers.get('switch')
  if (!isSwitch(provider)) throw new Error('the device has no switch')
  return provider
}

describe('which board becomes its control', () => {
  it('one control: that form, taken by itself; settings, sensors and buttons are not controls', async () => {
    const w = await board([RELAY, ...REST])
    expect(w.last.forms).toEqual([
      { key: 'switch-relay', type: DeviceType.Switch, label: 'Switch' },
    ])
    expect(w.last.fold).toEqual({ type: DeviceType.Switch, primaryChildKey: 'switch-relay' })
    // The register that found the board unread declared nothing, and the board is read once.
    expect(w.registered.map((r) => r.fold === null)).toEqual([true, false])
  })

  it.each([
    [LAMP, 'light-lamp', DeviceType.Light],
    [SHUTTER, 'cover-shutter', DeviceType.Cover],
  ] as const)('a lone %o folds too', async (entity, key, type) => {
    expect((await board([entity])).last.fold).toEqual({ type, primaryChildKey: key })
  })

  it('several controls: each is a form, named, and the board stays a container', async () => {
    const w = await board([RELAY, SECOND, SHUTTER, ...REST])
    expect(w.last.forms).toEqual([
      { key: 'switch-relay', type: DeviceType.Switch, label: 'Switch, Relay' },
      { key: 'switch-pump', type: DeviceType.Switch, label: 'Switch, Pump' },
      { key: 'cover-shutter', type: DeviceType.Cover, label: 'Cover, Shutter' },
    ])
    expect(w.last.fold).toBeNull()
  })

  it('no control: a container with nothing to pick, never rebuilt for it', async () => {
    const w = await board(REST)
    expect(w.last).toEqual({ fold: null, forms: [] })
    expect(w.registered).toHaveLength(1)
  })

  it('a garage door is a form, never taken by itself', async () => {
    const w = await board([GARAGE])
    expect(w.last.forms.map((form) => form.key)).toEqual(['cover-big_door'])
    expect(w.last.fold).toBeNull()
  })

  it.each([
    ['garage', DeviceRole.CoverGarage],
    ['gate', DeviceRole.CoverGate],
    ['door', DeviceRole.CoverDoor],
  ])('a cover of class %s asks before it moves, as a child and as the board', async (deviceClass, role) => {
    const w = await board([{ ...GARAGE, deviceClass }])
    const child = w.device.getAccessoryChildren().find((s) => s.stableIdSuffix === 'cover-big_door')
    expect(child?.meta.role).toBe(role)
    await w.applyForm('cover-big_door')
    expect(w.device.role).toBe(role)
  })

  it('a role the operator gave a garage door wins over its class', async () => {
    world.childRoles.set('cover-big_door', DeviceRole.CoverShutter)
    const w = await board([GARAGE])
    await w.applyForm('cover-big_door')
    expect(w.device.role).toBe(DeviceRole.CoverShutter)
  })

  it('a shutter gets no role from its class', async () => {
    const w = await board([SHUTTER])
    const child = w.device.getAccessoryChildren().find((s) => s.stableIdSuffix === 'cover-shutter')
    expect(child?.meta.role).toBeUndefined()
  })

  it('a cover the operator called a garage is not taken by itself, and keeps asking once picked', async () => {
    world.childRoles.set('cover-shutter', DeviceRole.CoverGarage)
    const w = await board([SHUTTER])
    expect(w.last.forms).toHaveLength(1)
    expect(w.last.fold).toBeNull()
    await w.applyForm('cover-shutter')
    expect(w.device.role).toBe(DeviceRole.CoverGarage)
    await w.unfold()
    const child = w.device.getAccessoryChildren().find((s) => s.stableIdSuffix === 'cover-shutter')
    expect(child?.meta.role).toBe(DeviceRole.CoverGarage)
  })

  it('what the operator set on a child cannot be read: nothing is decided, the next connect asks', async () => {
    world.rolesReadable = false
    const w = await board([SHUTTER])
    expect(w.registered).toEqual([{ fold: null, forms: [] }])
    w.rolesReadable = true
    await w.connect(decoded([SHUTTER]))
    expect(w.last.fold?.primaryChildKey).toBe('cover-shutter')
  })

  it('a control this addon cannot show (a climate, a lock) keeps the board a container', async () => {
    const w = await board([RELAY], { unmapped: ['climate'] })
    expect(w.last.forms).toHaveLength(1)
    expect(w.last.fold).toBeNull()
  })

  it('an infrared board is its transmitter: the light on it is a form, never taken by itself', async () => {
    const w = await board([LAMP], { services: [IR_SERVICE] })
    expect(w.last.forms.map((form) => form.key)).toEqual(['light-lamp'])
    expect(w.last.fold).toBeNull()
    expect(w.childKeys).toEqual(['light-lamp', 'svc:send_raw'])
  })

  it('an infrared board with no control has no form', async () => {
    expect((await board([], { services: [IR_SERVICE] })).last).toEqual({ fold: null, forms: [] })
  })

  it('a board with sub-devices is several devices: it never folds by itself', async () => {
    const w = await board([RELAY, { ...LAMP, type: 'light', deviceId: 3 }])
    expect(w.last.forms).toHaveLength(2)
    const lone = new BoardWorld()
    await lone.connect(decoded([{ ...RELAY, type: 'switch', deviceId: 3 }]))
    await lone.register()
    expect(lone.last.forms).toHaveLength(1)
    expect(lone.last.fold).toBeNull()
    await lone.stop()
  })
})

describe('a board that is its control', () => {
  it('has the control, drives it and follows it; everything else stays a child', async () => {
    const w = await board([RELAY, ...REST])
    await w.applyForm('switch-relay')
    expect(w.device.type).toBe(DeviceType.Switch)
    expect([...w.childKeys].toSorted()).toEqual([...REST_KEYS].toSorted())
    await switchOf(w).setState({ on: true })
    expect(w.link?.commands).toEqual([{ type: 'switch', id: 'switch-relay', state: true }])
    w.link?.push({ type: 'switch', id: 'switch-relay', state: true })
    expect(w.device.runtimeState.getCapState<SwitchStatus>('switch')?.on).toBe(true)
    expect(w.last.fold).toEqual({ type: DeviceType.Switch, primaryChildKey: 'switch-relay' })
  })

  it('a cover carries its stop and its position', async () => {
    const w = await board([SHUTTER], {
      states: [{ type: 'cover', id: 'cover-shutter', position: 0.4 }],
    })
    await w.applyForm('cover-shutter')
    expect(w.device.features).toEqual(['resyncable', 'cover-stoppable'])
    expect(w.device.runtimeState.getCapState<CoverStatus>('cover')?.position).toBe(40)
  })

  it('comes back from its row with the board away: same type, same forms, refusing by name', async () => {
    const w = await board([RELAY, SECOND])
    await w.applyForm('switch-pump')
    w.disconnect()
    await w.register()
    expect(w.device.type).toBe(DeviceType.Switch)
    expect(w.device.online).toBe(false)
    expect(w.last.forms.map((form) => form.key)).toEqual(['switch-relay', 'switch-pump'])
    await expect(switchOf(w).setState({ on: true })).rejects.toThrow(/not connected/)
    await w.connect(decoded([RELAY, SECOND]))
    expect(w.device.online).toBe(true)
    await switchOf(w).setState({ on: false })
    expect(w.link?.commands).toEqual([{ type: 'switch', id: 'switch-pump', state: false }])
  })

  it('is restored by the board class, whatever its type; a child is not', () => {
    class Probe extends ESPHomeProviderAddon {
      classOf(type: DeviceType, stableId: string): DeviceConstructor<IDevice> | undefined {
        return this.deviceClassForRow({ type, stableId, config: {} })
      }
    }
    const probe = new Probe()
    expect(probe.classOf(DeviceType.Switch, BOARD_STABLE_ID)).toBe(EspContainerDevice)
    expect(probe.classOf(DeviceType.Container, BOARD_STABLE_ID)).toBe(EspContainerDevice)
    expect(probe.classOf(DeviceType.Switch, `${BOARD_STABLE_ID}-switch-relay`)).toBeUndefined()
  })
})

describe('a board offline at boot', () => {
  it('keeps the rule and the forms of its last list, and changes nothing', async () => {
    const w = await board([RELAY])
    w.disconnect()
    await w.register()
    expect(w.last.forms).toHaveLength(1)
    expect(w.last.fold?.primaryChildKey).toBe('switch-relay')
    expect(w.childKeys).toEqual([])
  })

  it('that never answered says nothing', async () => {
    await world.register()
    expect(world.last).toEqual({ fold: null, forms: [] })
  })
})

describe('a firmware update changes the entities', () => {
  it('a second control before the fold was applied: the rule is withdrawn, both are forms', async () => {
    const w = await board([RELAY])
    await w.connect(decoded([RELAY, SECOND]))
    expect(w.last.fold).toBeNull()
    expect(w.last.forms).toHaveLength(2)
  })

  it('a register before the new list was stored declares nothing', async () => {
    const w = await board([RELAY])
    const { config } = w
    await w.connect(decoded([RELAY, SECOND]))
    w.config = config
    const before = w.registered.length
    await w.register()
    expect(w.registered[before]?.fold).toBeNull()
  })

  it('a second control on a folded board: it stays what it is, the new one is a child and a form', async () => {
    const w = await board([RELAY])
    await w.applyForm('switch-relay')
    await w.connect(decoded([RELAY, SECOND]))
    expect(w.device.type).toBe(DeviceType.Switch)
    expect(w.childKeys).toEqual(['switch-pump'])
    expect(w.last.fold?.primaryChildKey).toBe('switch-relay')
    expect(w.last.forms.map((form) => form.key).toSorted()).toEqual(['switch-pump', 'switch-relay'])
  })

  it('back to one control, the board follows the rule again', async () => {
    const w = await board([RELAY, SECOND])
    await w.connect(decoded([RELAY]))
    expect(w.last.fold?.primaryChildKey).toBe('switch-relay')
  })

  it('the control it became is gone: unavailable, said once, still its form; back when the entity is', async () => {
    const w = await board([RELAY, ...REST])
    await w.applyForm('switch-relay')
    await w.connect(decoded(REST))
    await w.connect(decoded(REST))
    expect(w.device.type).toBe(DeviceType.Switch)
    expect(w.device.online).toBe(false)
    expect(w.last.forms.map((form) => form.key)).toEqual(['switch-relay'])
    const said = w.logs.filter((line) => line.level === 'warn' && line.message.includes('gone'))
    expect(said).toHaveLength(1)
    expect(said[0]?.extras).toMatchObject({ tags: { deviceId: 7 } })
    await w.connect(decoded([RELAY, ...REST]))
    expect(w.device.online).toBe(true)
  })
})

describe('a renamed entity', () => {
  const MAIN: Entity = { type: 'switch', key: 31, name: 'Main relay', objectId: 'main_relay' }

  it('is followed by the board that is that control: same form key, new entity', async () => {
    const w = await board([RELAY, SECOND])
    await w.applyForm('switch-relay')
    await w.connect(decoded([MAIN, SECOND]))
    expect(w.device.online).toBe(true)
    expect(w.last.fold?.primaryChildKey).toBe('switch-relay')
    expect(w.last.forms).toContainEqual({
      key: 'switch-relay',
      type: DeviceType.Switch,
      label: 'Switch, Main relay',
    })
    await switchOf(w).setState({ on: true })
    expect(w.link?.commands).toEqual([{ type: 'switch', id: 'switch-main_relay', state: true }])
    expect(w.childKeys).toEqual(['switch-pump'])
    // The way back creates the child the core waits for, under the key the pick was made with.
    await w.unfold()
    expect(w.childKeys).toEqual(['switch-relay', 'switch-pump'])
    const child = w.device.getAccessoryChildren()[0]
    expect(child?.config).toMatchObject({ entityId: 'switch-main_relay' })
    await w.connect(decoded([MAIN, SECOND]))
    expect(w.childKeys).toEqual(['switch-relay', 'switch-pump'])
  })

  it('is not guessed: two new controls of the kind, or one of another class', async () => {
    const w = await board([RELAY])
    await w.applyForm('switch-relay')
    await w.connect(decoded([MAIN, SECOND]))
    expect(w.device.online).toBe(false)

    const door = new BoardWorld()
    await door.connect(decoded([SHUTTER]))
    await door.register()
    await door.applyForm('cover-shutter')
    await door.connect(decoded([GARAGE]))
    expect(door.device.online).toBe(false)
    expect(door.childKeys).toEqual(['cover-big_door'])
    await door.stop()
  })
})
