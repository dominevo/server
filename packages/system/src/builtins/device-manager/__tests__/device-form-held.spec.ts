/**
 * What holds a change of form up, and what does not (planning#1462): the settings an integration
 * made for one form never reach the next, nothing recorded is forgotten because its child is gone,
 * giving back a withdrawn fold ends, and every wait says what it waits for.
 */
import { DeviceType, EventCategory } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeHook } from './device-manager-harness.js'
import {
  ADDON,
  applyForm,
  FORMS,
  type FoldWorld,
  folded,
  foldWorld,
  lockWithSettings,
  need,
  rowOf,
  tooOld,
} from './fold-world.js'

const HOUR = 3_600_000
const formsOf = (w: FoldWorld) => w.h.provider.getDeviceForms({ deviceId: w.parent })
const previewOf = (w: FoldWorld, key: string) =>
  w.h.provider.setDeviceForm({ deviceId: w.parent, key, dryRun: true })
const settingsOf = (w: FoldWorld, id: number) => w.deviceSettings.get(id) ?? {}
const changeOf = async (w: FoldWorld) => Object((await rowOf(w))['formChange'])
const writesOf = (w: FoldWorld): number => w.hook.repointCalls.filter((c) => !c.dryRun).length

const ready = (w: FoldWorld): void =>
  w.h.emitBusEvent(EventCategory.SystemReadyState, {
    capName: 'device-removal-hook',
    state: 'ready',
    scope: { type: 'global' },
    generation: 1,
  })

const registerParent = async (w: FoldWorld, automatic: 'ep1' | 'container'): Promise<void> => {
  await w.h.provider.registerDevice({
    addonId: ADDON,
    stableId: 'node-1',
    id: w.parent,
    type: DeviceType.Container,
    name: 'Door node',
    parentDeviceId: null,
    config: {},
    forms: { ...FORMS, automatic },
    ...(automatic === 'ep1' ? { fold: { type: DeviceType.Lock, primaryChildKey: 'ep1' } } : {}),
  })
  await w.settled()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('settings of one form that are not given back', () => {
  it('are named in the preview with what they would do, and are not settled by confirming it', async () => {
    const w = await lockWithSettings()
    tooOld(w)
    const { back } = await previewOf(w, 'ep2')
    expect(back?.stays).toEqual(
      ['invert', 'delay'].toSorted().map((refId) =>
        expect.objectContaining({
          refId,
          reason: 'cannot-move',
          risk: 'other-control',
          cause: { code: 'owner-outdated', owner: ADDON },
        }),
      ),
    )
    expect((await applyForm(w, 'ep2')).status).toBe('pending')
    await w.settled()
    expect((await changeOf(w)).accepted).toEqual([])
    expect(await rowOf(w)).toMatchObject({ type: 'container' })
  })

  it('hold the next fold up after the tries are spent too, under their real names', async () => {
    const w = await lockWithSettings()
    const relay = need(await w.childId('ep2'))
    const integration = tooOld(w)
    await applyForm(w, 'ep2')
    await vi.advanceTimersByTimeAsync(30 * HOUR)
    await w.settled()
    expect(await rowOf(w)).toMatchObject({ type: 'container', formChange: null })
    expect(await w.childId('ep2')).toBe(relay)
    const forms = await formsOf(w)
    expect(forms?.current).toBe('container')
    expect(forms?.left.map((ref) => [ref.refId, ref.risk]).toSorted()).toEqual([
      ['delay', 'may-stop'],
      ['invert', 'may-stop'],
    ])
    // Neither a register, nor a restart, nor another look takes the form with them on the device.
    await w.restart()
    expect(await w.childId('ep2')).toBe(relay)
    expect((await previewOf(w, 'ep2')).refusals).toContainEqual({
      code: 'settings-held',
      thing: { kind: 'device-link', owner: ADDON, refId: 'invert', label: 'Setting invert' },
      cause: { code: 'owner-outdated', owner: ADDON },
    })

    integration.old = false
    ready(w)
    await vi.waitFor(async () => expect(await w.childId('ep2')).toBeNull())
    await w.settled()
    expect(await formsOf(w)).toMatchObject({ current: 'ep2', left: [] })
    expect(settingsOf(w, need(await w.childId('ep1')))).toEqual({ invert: true, delay: 3 })
    expect(settingsOf(w, w.parent)).toEqual({})
  })

  it('do not hold up the form they were made for', async () => {
    const w = await lockWithSettings()
    tooOld(w)
    await applyForm(w, 'container')
    await vi.advanceTimersByTimeAsync(30 * HOUR)
    await w.settled()
    expect((await formsOf(w))?.left).toHaveLength(2)
    expect((await applyForm(w, 'ep1')).status).toBe('applied')
    await w.settled()
    expect((await formsOf(w))?.left).toEqual([])
    expect(settingsOf(w, w.parent)).toEqual({ invert: true, delay: 3 })
  })

  it('a device that holds none is not held up by an integration that cannot give any back', async () => {
    const w = await lockWithSettings()
    w.deviceSettings.set(w.parent, {})
    tooOld(w)
    expect((await applyForm(w, 'ep2')).status).toBe('applied')
  })

  it('whose names cannot be read are one unnamed thing, which holds the next form up as well', async () => {
    const w = await lockWithSettings()
    tooOld(w)
    w.settingsReadable.current = false
    const { back } = await previewOf(w, 'ep2')
    expect(back?.stays).toMatchObject([{ refId: '*settings', risk: 'other-control' }])
    expect((await applyForm(w, 'container')).status).toBe('pending')
    expect((await changeOf(w)).accepted).toEqual([])
    await vi.advanceTimersByTimeAsync(30 * HOUR)
    await w.settled()
    expect((await formsOf(w))?.left).toMatchObject([{ refId: '*settings' }])
    w.settingsReadable.current = true
    expect((await previewOf(w, 'ep2')).refusals).toContainEqual(
      expect.objectContaining({ code: 'settings-held' }),
    )
  })
})

describe('what is left of a child that is gone', () => {
  it('is kept with the reason, and given back when the child exists again', async () => {
    const { w } = await folded()
    const porch = w.automations.find((a) => a.id === 'porch')
    if (porch !== undefined) porch.stuck = true
    await applyForm(w, 'container')
    await w.settled()
    if (porch !== undefined) porch.stuck = false
    await w.h.provider.remove({ deviceId: need(await w.childId('ep1')) })
    await w.settled()

    const result = await applyForm(w, 'container')
    const gone = { code: 'part-gone' }
    expect(result.refusals).toMatchObject([
      { code: 'thing-stays', thing: { label: 'Automation porch' }, cause: gone },
    ])
    expect((await formsOf(w))?.left).toMatchObject([{ refId: 'porch', cause: gone }])

    await w.restart()
    expect(await applyForm(w, 'container')).toMatchObject({ status: 'applied', refusals: [] })
    expect(w.holdersOf('porch')).toEqual([await w.childId('ep1')])
    expect((await formsOf(w))?.left).toEqual([])
  })
})

/** A fold that moved `porch`, was refused `gate`, and is still under way. */
async function halfDone(): Promise<{ w: FoldWorld; child: number }> {
  const w = await foldWorld()
  const child = need(await w.childId('ep1'))
  w.automations.push({ id: 'porch', devices: [child] }, { id: 'gate', devices: [child] })
  const gate = w.automations.find((a) => a.id === 'gate')
  w.hook.onRepoint = async (call) => {
    if (gate !== undefined && call.only === undefined) gate.stuck = !call.dryRun
  }
  await registerParent(w, 'ep1')
  expect(w.holdersOf('porch')).toEqual([w.parent])
  return { w, child }
}
const pickContainer = (w: FoldWorld) =>
  w.h.provider.setDeviceForm({ deviceId: w.parent, key: 'container', dryRun: false })

describe('giving back a fold that was withdrawn', () => {
  it('keeps the record when the child is gone, and answers it', async () => {
    const { w, child } = await halfDone()
    await w.h.settingsStore.backend.delete({
      collection: 'device-manager:devices',
      key: String(child),
    })
    w.integration.createsChildren = false
    w.integration.restores = false
    await w.restart()
    const result = await pickContainer(w)
    const cause = { code: 'part-gone' }
    expect(result.refusals).toContainEqual(
      expect.objectContaining({
        code: 'thing-stays',
        thing: expect.objectContaining({ refId: 'porch' }),
        cause,
      }),
    )
    expect((await rowOf(w))['formChange']).toBeNull()
    expect((await formsOf(w))?.left).toContainEqual(
      expect.objectContaining({ refId: 'porch', cause }),
    )
  })

  it('is shown while it waits, and ends after about a day with what stayed on the record', async () => {
    const { w } = await halfDone()
    const answer = w.hook.answerRepoint
    w.hook.answerRepoint = () => ({ read: 'failed', error: 'starting', references: [] })
    expect((await pickContainer(w)).status).toBe('pending')
    expect(await formsOf(w)).toMatchObject({
      changeable: true,
      reasons: [],
      waiting: [{ code: 'owner-failed', owner: 'core-blocks', detail: 'starting' }],
    })
    const asked = w.hook.repointCalls.length
    for (let i = 0; i < 10; i += 1) await registerParent(w, 'container')
    expect(w.hook.repointCalls).toHaveLength(asked)

    await vi.advanceTimersByTimeAsync(30 * HOUR)
    await w.settled()
    expect(w.hook.repointCalls.length - asked).toBeLessThan(25)
    expect((await rowOf(w))['formChange']).toBeNull()
    expect(await formsOf(w)).toMatchObject({ changeable: true, reasons: [], waiting: [] })
    expect((await formsOf(w))?.left.map((ref) => ref.refId)).toContain('porch')
    const after = w.hook.repointCalls.length
    await vi.advanceTimersByTimeAsync(48 * HOUR)
    expect(w.hook.repointCalls).toHaveLength(after)

    w.hook.answerRepoint = answer
    await pickContainer(w)
    expect(w.holdersOf('porch')).toEqual([await w.childId('ep1')])
  })
})

describe('a wait that a pick can end', () => {
  it('leaves the device changeable, and picking the form again ends it', async () => {
    const { w, child } = await halfDone()
    const answer = w.hook.answerRepoint
    w.hook.answerRepoint = () => ({ read: 'failed', error: 'starting', references: [] })
    expect((await pickContainer(w)).status).toBe('pending')
    expect(await formsOf(w)).toMatchObject({ changeable: true, reasons: [] })
    expect((await formsOf(w))?.waiting).toMatchObject([{ detail: 'starting' }])

    w.hook.answerRepoint = answer
    w.hook.onRepoint = undefined
    for (const automation of w.automations) automation.stuck = false
    expect((await applyForm(w, 'ep1')).status).toBe('applied')
    await w.settled()
    expect(await w.childId('ep1')).not.toBe(child)
    expect(await formsOf(w)).toMatchObject({ current: 'ep1', changeable: true, waiting: [] })
  })
})

describe('a change that waits', () => {
  it('says that the integration has to create the child', async () => {
    const { w } = await folded()
    w.integration.createsChildren = false
    await applyForm(w, 'container')
    // By the name of its form, never by its key.
    const reasons = [{ code: 'under-way' }, { code: 'part-not-created', part: 'Lock' }]
    expect((await formsOf(w))?.reasons).toEqual(reasons)
    expect((await previewOf(w, 'ep2')).refusals).toEqual(reasons)
  })

  it('says which owner did not move what', async () => {
    const { w } = await folded()
    const answer = w.hook.answerRepoint
    w.hook.answerRepoint = async (input) =>
      input.only !== undefined && !input.dryRun
        ? { read: 'failed', error: 'the bridge is down', references: [] }
        : ((await answer?.(input)) ?? { read: 'ok', error: null, references: [] })
    await applyForm(w, 'container')
    expect((await formsOf(w))?.reasons).toMatchObject([
      { code: 'under-way' },
      {
        code: 'thing-stays',
        thing: { label: 'Automation porch' },
        cause: { code: 'owner-failed', owner: 'core-blocks', detail: 'the bridge is down' },
      },
    ])
  })

  it('a pass that could not judge anybody uses up no spaced try', async () => {
    const { w } = await folded()
    const answer = w.hook.answerRepoint
    w.hook.answerRepoint = async (input) =>
      input.only !== undefined && !input.dryRun
        ? { read: 'failed', error: 'down', references: [] }
        : ((await answer?.(input)) ?? { read: 'ok', error: null, references: [] })
    await applyForm(w, 'container')
    await w.settled()
    w.hookListFails.current = true
    // The spaced try that is due breaks, and so does every pass of the hours that follow.
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    await w.settled()
    w.hookListFails.current = false
    const writes = writesOf(w)
    for (let i = 0; i < 40 && writesOf(w) === writes; i += 1) {
      await vi.advanceTimersByTimeAsync(10_000)
      await w.settled()
    }
    // The first pass that judges again is not a spaced try either.
    expect(writesOf(w)).toBe(writes + 1)
    expect((await changeOf(w)).tries).toBe(0)
  })
})

describe('an owner that cannot say what names the device', () => {
  const brokenUse = (w: FoldWorld, owner: string): void => {
    const hook = fakeHook(owner)
    hook.answerRepoint = (input) => ({
      read: 'ok',
      error: null,
      references: [],
      ...(input.only === undefined ? {} : { selected: true }),
    })
    hook.answerUse = () => ({ read: 'failed', error: 'its store is broken', references: [] })
    w.hooks.push(hook)
  }

  it('and has nothing to do with the change is named and holds nothing up', async () => {
    const { w } = await folded()
    brokenUse(w, 'some-addon')
    const preview = await previewOf(w, 'container')
    expect(preview).toMatchObject({ status: 'dry-run', refusals: [] })
    expect(preview.back?.unread).toEqual(['some-addon'])
    expect((await applyForm(w, 'container')).status).toBe('applied')
  })

  it('and is known to keep references refuses the change, with the reason', async () => {
    const { w } = await folded()
    brokenUse(w, 'export-hap')
    const preview = await previewOf(w, 'container')
    expect(preview.status).toBe('refused')
    expect(preview.refusals).toEqual([
      { code: 'owner-unread', owner: 'export-hap', detail: 'its store is broken' },
    ])
  })

  it('refuses the change when the fold kept no record to rule it out with', async () => {
    const { w } = await folded()
    brokenUse(w, 'some-addon')
    const { repointed: _gone, ...fold } = Object(await rowOf(w))['fold']
    await w.h.settingsStore.backend.updateWhere({
      collection: 'device-manager:devices',
      filter: { where: { id: String(w.parent) } },
      data: { fold },
    })
    await w.restart()
    expect((await previewOf(w, 'container')).refusals).toMatchObject([
      { code: 'owner-unread', owner: 'some-addon' },
    ])
  })
})
