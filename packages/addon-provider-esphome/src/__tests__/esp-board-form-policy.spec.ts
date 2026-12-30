/**
 * The rule for a board that becomes its only control by itself (planning#1462). It is switched off
 * (`BOARD_FORM_POLICY`); this spec switches it on, so that turning the policy keeps every exception.
 */
import { DeviceRole, DeviceType } from '@dominevo/types'
import type { Entity } from 'esphome-client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

vi.mock('../board-form-policy.js', () => ({ BOARD_FORM_POLICY: 'by-itself' }))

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
    // The register that found the board unread declared nothing, and the board is read once.
    expect(w.registered.map((r) => r.fold === null)).toEqual([true, false])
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

  it('nor one the operator called so on its child', async () => {
    world.childNames.set('switch-relay', 'Gate')
    expect((await board([RELAY])).last.fold).toBeNull()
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
    expect(w.registered[before]?.fold).toBeNull()
  })

  it('back to one control, the board follows the rule again', async () => {
    const w = await board([RELAY, SECOND])
    await w.connect(decoded([RELAY]))
    expect(w.last.fold?.primaryChildKey).toBe('switch-relay')
  })
})
