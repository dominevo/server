/** Which ESPHome board becomes its control by itself, and every board that does not (planning#1462). */
import { DeviceRole, DeviceType } from '@dominevo/types'
import type { Entity } from 'esphome-client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  BoardWorld,
  decoded,
  GARAGE,
  IR_SERVICE,
  LAMP,
  RELAY,
  REST,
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

describe('which board becomes its control', () => {
  it('one with a single control, whatever settings, sensors and buttons it has', async () => {
    const w = await board([RELAY, ...REST])
    expect(w.last.fold).toEqual({ type: DeviceType.Switch, primaryChildKey: 'switch-relay' })
    // Unread, then rebuilt from what was read: each registers, probes and registers again, and only the
    // last one has read the names.
    expect(w.registered.map((r) => r.fold === null)).toEqual([true, true, true, false])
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

  it.each([
    [LAMP, 'light-lamp', DeviceType.Light],
    [SHUTTER, 'cover-shutter', DeviceType.Cover],
  ] as const)('a lone %o folds too', async (entity, key, type) => {
    expect((await board([entity])).last.fold).toEqual({ type, primaryChildKey: key })
  })

  it('several controls stay a container', async () => {
    expect((await board([RELAY, SECOND, ...REST])).last.fold).toBeNull()
  })

  it('a garage door by its class is not taken, nor a cover the operator called one', async () => {
    expect((await board([GARAGE])).last.fold).toBeNull()
    const named = new BoardWorld()
    named.childRoles.set('cover-shutter', DeviceRole.CoverGarage)
    await named.connect(decoded([SHUTTER]))
    await named.register()
    expect(named.last.fold).toBeNull()
    await named.stop()
  })

  it.each([
    ['a relay', { type: 'switch', key: 41, name: 'Gate', objectId: 'gate' }],
    ['a relay', { type: 'switch', key: 42, name: 'Garage relay', objectId: 'garage_relay' }],
    ['a cover without a class', { type: 'cover', key: 43, name: 'Front door', objectId: 'front' }],
  ] as const)('%s whose only name says a way in is not taken: %o', async (_what, entity) => {
    const w = await board([entity])
    expect(w.last.forms).toHaveLength(1)
    expect(w.last.fold).toBeNull()
  })

  it('an entry panel is not its one switch: a button that opens a way in keeps the board', async () => {
    const w = await board([
      RELAY,
      { type: 'button', key: 44, name: 'Doorbell Door', objectId: 'door' },
    ])
    expect(w.last.forms).toHaveLength(1)
    expect(w.last.fold).toBeNull()
  })

  it('a light on a board that measures something is its status light', async () => {
    const climate: Entity = {
      type: 'sensor',
      key: 45,
      name: 'Temp',
      objectId: 'temp',
      deviceClass: 'temperature',
    }
    const w = await board([LAMP, climate])
    expect(w.last.forms).toHaveLength(1)
    expect(w.last.fold).toBeNull()
  })

  it('a dimmer that reads its own power is a light', async () => {
    const power: Entity = {
      type: 'sensor',
      key: 46,
      name: 'Power',
      objectId: 'power',
      deviceClass: 'power',
    }
    expect((await board([LAMP, power])).last.fold?.primaryChildKey).toBe('light-lamp')
  })

  it('nor one the operator called so on its child', async () => {
    world.childNames.set('switch-relay', 'Gate')
    expect((await board([RELAY])).last.fold).toBeNull()
  })

  it.each([
    'Garage door',
    'Front door lock',
    'Gate',
  ])('nor the relay of a board called %s', async (name) => {
    world.name = name
    const w = await board([RELAY])
    expect(w.last.forms).toHaveLength(1)
    expect(w.registered.every((r) => r.fold === null)).toBe(true)
  })

  it('nor the relay of a board whose firmware calls it a gate, whatever the operator calls it', async () => {
    const w = await board([RELAY], { friendlyName: 'Driveway gate' })
    expect(w.last.forms).toHaveLength(1)
    expect(w.last.fold).toBeNull()
  })

  it('a light opens nothing: the light of a board called after a door is taken', async () => {
    world.name = 'Front door light'
    const w = await board([LAMP], { friendlyName: 'Front door light' })
    expect(w.last.fold?.primaryChildKey).toBe('light-lamp')
  })
})

const CLIMATE: Entity = {
  type: 'sensor',
  key: 45,
  name: 'Temp',
  objectId: 'temp',
  deviceClass: 'temperature',
}
const DOOR_BUTTON: Entity = { type: 'button', key: 44, name: 'Doorbell Door', objectId: 'door' }

/** The row a board has from the release that stored its parts and did not say which rule read them. */
async function storedByTheFirstRule(entities: readonly Entity[]): Promise<BoardWorld> {
  const w = await board(entities)
  const { partsRule: _rule, ...config } = w.config
  w.config = { ...config, otherMainParts: [] }
  w.disconnect()
  w.registered.length = 0
  return w
}

describe('a board whose parts were stored by the first version of the rule', () => {
  it.each([
    ['a sensor board with a status light', [LAMP, CLIMATE]],
    ['an entry panel', [RELAY, DOOR_BUTTON]],
    ['a relay', [RELAY]],
  ] as const)('%s declares nothing while it is away, and keeps its forms', async (_what, list) => {
    const w = await storedByTheFirstRule(list)
    await w.register()
    expect(w.registered.map((r) => r.fold)).toEqual([null, null])
    expect(w.last.forms).toHaveLength(1)
  })

  it.each([
    ['a sensor board with a status light', [LAMP, CLIMATE], undefined],
    ['an entry panel', [RELAY, DOOR_BUTTON], undefined],
    ['a relay', [RELAY], 'switch-relay'],
  ] as const)('%s is judged when it connects, with no restart', async (_what, list, key) => {
    const w = await storedByTheFirstRule(list)
    await w.register()
    await w.connect(decoded(list))
    expect(w.last.fold?.primaryChildKey).toBe(key)
    if (key === undefined) expect(w.registered.every((r) => r.fold === null)).toBe(true)
  })

  it('connected before it is registered, it is judged at once', async () => {
    const w = await storedByTheFirstRule([RELAY])
    await w.connect(decoded([RELAY]))
    expect(w.last.fold?.primaryChildKey).toBe('switch-relay')
  })

  it('a form that was applied stays, away and connected, and the row is not written for it', async () => {
    const w = await board([LAMP, CLIMATE])
    await w.applyForm('light-lamp')
    const { partsRule: _rule, ...config } = w.config
    w.config = config
    w.disconnect()
    w.registered.length = 0
    await w.register()
    await w.connect(decoded([LAMP, CLIMATE]))
    expect(new Set(w.registered.map((r) => r.fold?.primaryChildKey))).toEqual(
      new Set(['light-lamp']),
    )
    expect(w.device.type).toBe(DeviceType.Light)
    expect(w.config).toEqual(config)
  })
})

describe('a name given after the last connect', () => {
  it('of the control: the board away at boot does not declare what its old name allowed', async () => {
    const w = await board([RELAY])
    w.disconnect()
    w.childNames.set('switch-relay', 'Garage door')
    w.registered.length = 0
    await w.register()
    expect(w.registered.map((r) => r.fold)).toEqual([null, null])
  })

  it('of the board: the same', async () => {
    const w = await board([RELAY])
    w.disconnect()
    w.name = 'Gate'
    w.registered.length = 0
    await w.register()
    expect(w.registered.map((r) => r.fold)).toEqual([null, null])
  })

  it('cannot be read: nothing is declared, it is said, and the next probe asks again', async () => {
    const w = await board([RELAY])
    w.disconnect()
    w.rolesReadable = false
    w.registered.length = 0
    await w.register()
    expect(w.registered.map((r) => r.fold)).toEqual([null, null])
    expect(w.logs).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        message: 'esphome: the names of the board were not read; its form waits',
        extras: expect.objectContaining({ tags: { deviceId: 7 } }),
      }),
    )
    w.rolesReadable = true
    await w.device.reprobe()
    expect(w.last.fold?.primaryChildKey).toBe('switch-relay')
  })
})

describe('what a board declares over time', () => {
  it('away at boot, it keeps the rule and the forms of its last list, and changes nothing', async () => {
    const w = await board([RELAY])
    w.disconnect()
    await w.register()
    expect(w.last.forms).toHaveLength(1)
    expect(w.last.fold?.primaryChildKey).toBe('switch-relay')
    expect(w.childKeys).toEqual([])
  })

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
    expect(w.registered.slice(before, before + 2).map((r) => r.fold)).toEqual([null, null])
  })

  it('back to one control, the board follows the rule again', async () => {
    const w = await board([RELAY, SECOND])
    await w.connect(decoded([RELAY]))
    expect(w.last.fold?.primaryChildKey).toBe('switch-relay')
  })
})
