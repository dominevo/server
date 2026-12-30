/**
 * The forms an ESPHome board can take (planning#1462). Which one it takes by itself is in
 * `esp-board-fold.spec.ts`.
 */
import {
  type CoverStatus,
  type DeviceConstructor,
  DeviceRole,
  DeviceType,
  type IDevice,
  type SwitchStatus,
} from '@dominevo/types'
import type { Entity } from 'esphome-client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ESPHomeProviderAddon } from '../addon.js'
import { EspContainerDevice } from '../devices/esp-container-device.js'
import {
  BOARD_STABLE_ID,
  BoardWorld,
  coverOfClass,
  decoded,
  GARAGE,
  IR_SERVICE,
  LAMP,
  RELAY,
  REST,
  REST_KEYS,
  SECOND,
  SHUTTER,
} from './board-world.js'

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
  it('one control is a form, and taken once the board was read; settings, sensors and buttons are not controls', async () => {
    const w = await board([RELAY, ...REST])
    expect(w.last.forms).toEqual([
      { key: 'switch-relay', type: DeviceType.Switch, label: 'Switch' },
    ])
    expect(w.registered.filter((r) => r.fold !== null)).toHaveLength(1)
    expect(w.last.fold?.primaryChildKey).toBe('switch-relay')
    expect(w.device.type).toBe(DeviceType.Container)
    expect(w.childKeys).toContain('switch-relay')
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
    // The register and the one after its probe: a rebuild would add two more.
    expect(w.registered).toHaveLength(2)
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
    const w = await board([coverOfClass(deviceClass)])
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
    expect(w.registered.every((r) => r.fold === null && r.forms.length === 0)).toBe(true)
    w.rolesReadable = true
    await w.connect(decoded([SHUTTER]))
    expect(w.last.forms.map((form) => form.key)).toEqual(['cover-shutter'])
  })

  it('an infrared board with no control has no form', async () => {
    expect((await board([], { services: [IR_SERVICE] })).last).toEqual({ fold: null, forms: [] })
  })
})

describe('a control whose only name says a way in', () => {
  const GATE: Entity = { type: 'switch', key: 41, name: 'Gate', objectId: 'gate' }

  it('is offered, by its name, and never taken', async () => {
    const w = await board([GATE])
    expect(w.last).toEqual({
      fold: null,
      forms: [{ key: 'switch-gate', type: DeviceType.Switch, label: 'Switch' }],
    })
  })
})

describe('a board of sensors with a light on it', () => {
  it('is offered as a light and suggested as nothing but itself', async () => {
    const w = await board([LAMP, ...REST])
    expect(w.last.forms.map((form) => form.key)).toEqual(['light-lamp'])
    // No fold declared: the automatic form the hub shows is the container.
    expect(w.registered.every((r) => r.fold === null)).toBe(true)
    expect(w.device.type).toBe(DeviceType.Container)
  })
})

describe('a board that is its control', () => {
  it('has the role the control had when the form was picked, not at the last connect', async () => {
    const w = await board([SHUTTER])
    w.childRoles.set('cover-shutter', DeviceRole.CoverGarage)
    await w.applyForm('cover-shutter')
    expect(w.device.role).toBe(DeviceRole.CoverGarage)
    await w.connect(decoded([SHUTTER]))
    expect(w.device.role).toBe(DeviceRole.CoverGarage)
  })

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
  it('that never answered says nothing', async () => {
    await world.register()
    expect(world.last).toEqual({ fold: null, forms: [] })
  })
})

describe('a firmware update changes the entities', () => {
  it('a second control on a folded board: it stays what it is, the new one is a child and a form', async () => {
    const w = await board([RELAY])
    await w.applyForm('switch-relay')
    await w.connect(decoded([RELAY, SECOND]))
    expect(w.device.type).toBe(DeviceType.Switch)
    expect(w.childKeys).toEqual(['switch-pump'])
    expect(w.last.fold?.primaryChildKey).toBe('switch-relay')
    expect(w.last.forms.map((form) => form.key).toSorted()).toEqual(['switch-pump', 'switch-relay'])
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

  it.each([
    ['another MAC address', 'AA:BB:CC:00:00:99', 'mac-changed'],
    ['no MAC address', '', 'mac-unknown'],
  ])('is not followed on a board with %s: it drives nothing and says why', async (_what, mac, why) => {
    const w = await board([RELAY])
    await w.applyForm('switch-relay')
    // Asked twice: what the first connect stored must not make the second one agree.
    await w.connect(decoded([MAIN]), { mac })
    await w.connect(decoded([MAIN]), { mac })
    expect(w.device.online).toBe(false)
    await expect(switchOf(w).setState({ on: true })).rejects.toThrow(/gone/)
    expect(w.link?.commands).toEqual([])
    expect(w.logs).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        extras: expect.objectContaining({
          tags: { deviceId: 7 },
          meta: expect.objectContaining({ reason: why }),
        }),
      }),
    )
    // The board it was made of, with its own entity, is that control again.
    await w.connect(decoded([RELAY]))
    expect(w.device.online).toBe(true)
  })

  it('is not followed when the board it was made of never told its MAC address', async () => {
    const w = await board([RELAY], { mac: '' })
    await w.applyForm('switch-relay')
    await w.connect(decoded([MAIN]))
    expect(w.device.online).toBe(false)
    await expect(switchOf(w).setState({ on: true })).rejects.toThrow(/gone/)
  })

  it('is followed when the same board writes its MAC address another way', async () => {
    const w = await board([RELAY])
    await w.applyForm('switch-relay')
    await w.connect(decoded([MAIN]), { mac: 'aabbcc000001' })
    expect(w.device.online).toBe(true)
  })
})

describe('a new entity that has the id a control had before it was renamed', () => {
  const MAIN: Entity = { type: 'switch', key: 31, name: 'Main relay', objectId: 'main_relay' }

  it.each([
    ['first', [RELAY, MAIN]],
    ['last', [MAIN, RELAY]],
  ])('is a control of its own, listed %s, and the device keeps driving the renamed one', async (_at, list) => {
    const w = await board([RELAY])
    await w.applyForm('switch-relay')
    await w.connect(decoded([MAIN]))
    await w.connect(decoded(list))
    await switchOf(w).setState({ on: true })
    expect(w.link?.commands).toEqual([{ type: 'switch', id: 'switch-main_relay', state: true }])
    expect(w.childKeys).toEqual(['switch-relay-2'])
    expect(w.last.forms.map((form) => form.key).toSorted()).toEqual([
      'switch-relay',
      'switch-relay-2',
    ])
    // The key holds from then on.
    await w.connect(decoded(list))
    expect(w.childKeys).toEqual(['switch-relay-2'])
    const child = w.device.getAccessoryChildren()[0]
    expect(child?.config).toMatchObject({ entityId: 'switch-relay' })
  })

  it('a setting with that id is a child of its own too', async () => {
    const w = await board([RELAY])
    await w.applyForm('switch-relay')
    await w.connect(decoded([MAIN]))
    await w.connect(decoded([MAIN, { ...RELAY, type: 'switch', entityCategory: 1 }]))
    expect(w.childKeys).toEqual(['switch-relay-2'])
  })
})
