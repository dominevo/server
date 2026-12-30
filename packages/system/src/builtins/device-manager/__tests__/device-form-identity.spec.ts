/**
 * What a control IS survives a change of form (planning#1462): the role it has when the change is
 * made, the name and room that said what it moves, and a preview that names what nothing moves.
 *
 * Disarm checks: the role left out of `carryChildIdentity`; `role: null` left out of `commitBack`; the
 * role not given to the child in `driveBack`; the fill of a register that is going back; `child` left
 * out of the record of the fold; `lost` built from every reference instead of the unmoved ones.
 */
import { DeviceRole, DeviceType, type DeviceUseResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { fakeHook } from './device-manager-harness.js'
import { ADDON, applyForm, type FoldWorld, foldWorld, NODE, need, rowOf } from './fold-world.js'

const roleOf = async (w: FoldWorld, deviceId: number) =>
  (await w.h.provider.loadMeta({ deviceId }))?.role ?? null

const infoOf = async (w: FoldWorld) =>
  (await w.h.provider.listAll({ deviceIds: [w.parent], projection: 'slim' }))[0]

describe('the role of a control', () => {
  it('is the one the part has when the form is picked, not the one its integration states', async () => {
    const w = await foldWorld()
    w.integration.roles['ep1'] = DeviceRole.CoverShutter
    const child = need(await w.childId('ep1'))
    await w.h.provider.setRole({ deviceId: child, role: DeviceRole.CoverGarage })
    await applyForm(w, 'ep1')
    await w.settled()
    expect(await roleOf(w, w.parent)).toBe(DeviceRole.CoverGarage)
  })

  it('leaves the device with the form, and goes to the part as the operator last set it', async () => {
    const w = await foldWorld()
    w.integration.roles['ep1'] = DeviceRole.CoverShutter
    await applyForm(w, 'ep1')
    await w.h.provider.setRole({ deviceId: w.parent, role: DeviceRole.CoverGate })
    await applyForm(w, 'container')
    await w.settled()
    expect(await roleOf(w, w.parent)).toBeNull()
    expect(await roleOf(w, need(await w.childId('ep1')))).toBe(DeviceRole.CoverGate)
  })

  it('does not stay for the next control', async () => {
    const w = await foldWorld()
    w.integration.roles['ep1'] = DeviceRole.CoverGarage
    await applyForm(w, 'ep1')
    expect(await roleOf(w, w.parent)).toBe(DeviceRole.CoverGarage)
    await applyForm(w, 'ep2')
    await w.settled()
    expect((await rowOf(w))['type']).toBe(DeviceType.Switch)
    expect(await roleOf(w, w.parent)).toBeNull()
  })

  it('the one the container had of its own comes back to it', async () => {
    const w = await foldWorld()
    await w.h.provider.setRole({ deviceId: w.parent, role: DeviceRole.Outlet })
    const child = need(await w.childId('ep1'))
    await w.h.provider.setRole({ deviceId: child, role: DeviceRole.CoverGarage })
    await applyForm(w, 'ep1')
    expect(await roleOf(w, w.parent)).toBe(DeviceRole.CoverGarage)
    await applyForm(w, 'container')
    await w.settled()
    expect(await roleOf(w, w.parent)).toBe(DeviceRole.Outlet)
    expect(await roleOf(w, need(await w.childId('ep1')))).toBe(DeviceRole.CoverGarage)
  })

  it('a register in the old form while the device goes back does not bring it back', async () => {
    const w = await foldWorld()
    w.integration.roles['ep1'] = DeviceRole.CoverGarage
    await applyForm(w, 'ep1')
    w.integration.createsChildren = false
    expect((await applyForm(w, 'container')).status).toBe('pending')
    await w.h.provider.registerDevice({
      addonId: ADDON,
      stableId: NODE,
      id: w.parent,
      type: DeviceType.Lock,
      role: DeviceRole.CoverGarage,
      name: 'Door node',
      parentDeviceId: null,
      config: {},
    })
    expect(await roleOf(w, w.parent)).toBeNull()
  })

  it('a try that comes later does not undo a role given to the part since', async () => {
    const w = await foldWorld()
    w.integration.roles['ep1'] = DeviceRole.CoverGarage
    const child = need(await w.childId('ep1'))
    w.automations.push({ id: 'porch', devices: [child] })
    await applyForm(w, 'ep1')
    w.automations[0] = { id: 'porch', devices: [w.parent] }
    const move = w.hook.answerRepoint
    let refuse = false
    w.hook.answerRepoint = async (input) => {
      if (refuse && !input.dryRun) return { read: 'failed', error: 'busy', references: [] }
      return (await move?.(input)) ?? { read: 'ok', error: null, references: [] }
    }
    refuse = true
    expect((await applyForm(w, 'container')).status).toBe('pending')
    const again = need(await w.childId('ep1'))
    expect(await roleOf(w, again)).toBe(DeviceRole.CoverGarage)
    await w.h.provider.setRole({ deviceId: again, role: DeviceRole.CoverShutter })
    refuse = false
    await w.restart()
    expect((await rowOf(w))['formChange']).toBeNull()
    expect(await roleOf(w, again)).toBe(DeviceRole.CoverShutter)
  })
})

describe('the name and the room of the part', () => {
  it('are known of the device that took its place, and of no container', async () => {
    const w = await foldWorld()
    const child = need(await w.childId('ep1'))
    await w.h.provider.setName({ deviceId: w.parent, name: 'Board 3' })
    await w.h.provider.setName({ deviceId: child, name: 'Gate' })
    expect((await infoOf(w))?.absorbed).toBeUndefined()
    await applyForm(w, 'ep1')
    expect(await infoOf(w)).toMatchObject({
      name: 'Board 3',
      absorbed: { name: 'Gate', location: null, areaId: null },
    })
    await applyForm(w, 'container')
    await w.settled()
    expect((await infoOf(w))?.absorbed).toBeUndefined()
  })
})

describe('the preview names what nothing moves', () => {
  const uses =
    (named: Readonly<Record<number, DeviceUseResult['references']>>) =>
    (deviceId: number): DeviceUseResult => ({
      read: 'ok',
      error: null,
      references: named[deviceId] ?? [],
    })

  it('a dashboard, an access, the tags and the name in templates of the part', async () => {
    const w = await foldWorld()
    const child = need(await w.childId('ep1'))
    const access = (id: string, label: string) =>
      ({ kind: 'access', owner: 'panels', refId: id, label, effect: 'kept' }) as const
    const board = {
      kind: 'dashboard',
      owner: 'panels',
      refId: 'd1',
      label: 'Hall',
      effect: 'rewritten',
    } as const
    // It says what names a device, and cannot move any of it.
    const panels = fakeHook('panels')
    panels.answerUse = uses({
      [child]: [board, access('u1', 'Ann'), access('u2', 'Ben')],
      [w.parent]: [board, access('u2', 'Ben')],
    })
    const mute = fakeHook('mute')
    w.hooks.push(panels, mute)
    w.automations.push({ id: 'porch', devices: [child] })
    await w.h.provider.setTags({ deviceId: child, tags: ['Night'] })

    const { report } = await w.h.provider.setDeviceForm({
      deviceId: w.parent,
      key: 'ep1',
      dryRun: true,
    })

    expect(report?.lost?.map(({ kind, label }) => [kind, label])).toEqual([
      ['dashboard', 'Hall'],
      // Ben was given the device itself as well: he loses nothing.
      ['access', 'Ann'],
      ['tag', 'Night'],
      ['alias', 'ep1'],
    ])
    expect(report?.unread).toEqual(['mute'])
  })
})
