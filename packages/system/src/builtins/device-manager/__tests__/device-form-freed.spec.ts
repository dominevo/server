/**
 * What frees a device that settings of another form hold (planning#1462): a setting that is not on
 * the device any more holds nothing up, whether its child is gone or its integration cannot take it
 * back. And who asks again: a register does not, whatever may have changed the answer does.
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
const callsOf = (w: FoldWorld): number =>
  w.hook.repointCalls.length + w.settingsHook.repointCalls.length

const ready = (w: FoldWorld): void =>
  w.h.emitBusEvent(EventCategory.SystemReadyState, {
    capName: 'device-removal-hook',
    state: 'ready',
    scope: { type: 'global' },
    generation: 1,
  })

const TYPES = { ep1: DeviceType.Lock, ep2: DeviceType.Switch } as const

const registerParent = async (w: FoldWorld, automatic: keyof typeof TYPES): Promise<void> => {
  await w.h.provider.registerDevice({
    addonId: ADDON,
    stableId: 'node-1',
    id: w.parent,
    type: DeviceType.Container,
    name: 'Door node',
    parentDeviceId: null,
    config: {},
    forms: { ...FORMS, automatic },
    fold: { type: TYPES[automatic], primaryChildKey: automatic },
  })
  await w.settled()
}

const registerRelay = async (w: FoldWorld): Promise<void> => {
  await w.h.provider.registerDevice({
    addonId: ADDON,
    stableId: 'node-1-ep2',
    id: need(await w.childId('ep2')),
    type: DeviceType.Switch,
    name: 'ep2',
    parentDeviceId: w.parent,
    config: {},
  })
  await w.settled()
}

/** A device asked for `target` that kept the two settings of its lock: the tries to return them are spent. */
async function keptSettings(target: 'container' | 'ep2'): Promise<FoldWorld> {
  const w = await lockWithSettings()
  tooOld(w)
  await applyForm(w, target)
  await vi.advanceTimersByTimeAsync(30 * HOUR)
  await w.settled()
  expect((await formsOf(w))?.left).toHaveLength(2)
  return w
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a setting whose child is gone', () => {
  async function childGone(): Promise<FoldWorld> {
    const w = await keptSettings('container')
    await w.h.provider.remove({ deviceId: need(await w.childId('ep1')) })
    await w.settled()
    return w
  }

  it('holds the other forms up while the device has it, and the refusal says what frees it', async () => {
    const w = await childGone()
    const { refusals } = await previewOf(w, 'ep2')
    expect(refusals).toHaveLength(2)
    for (const refusal of refusals) {
      expect(refusal).toMatch(/^settings-held: Setting .*its child is gone/)
      expect(refusal).toContain('removing the setting from this device frees it as well')
    }
  })

  it('frees the device when it is removed from it', async () => {
    const w = await childGone()
    w.deviceSettings.set(w.parent, { delay: 3 })
    expect((await previewOf(w, 'ep2')).refusals).toEqual([
      expect.stringContaining('settings-held: Setting delay'),
    ])
    w.deviceSettings.set(w.parent, {})
    expect((await applyForm(w, 'ep2')).status).toBe('applied')
    await w.settled()
    expect(await formsOf(w)).toMatchObject({ current: 'ep2', left: [] })
  })

  it('that nobody could name frees the device once it is read and holds none', async () => {
    const w = await lockWithSettings()
    tooOld(w)
    w.settingsReadable.current = false
    await applyForm(w, 'container')
    await vi.advanceTimersByTimeAsync(30 * HOUR)
    await w.settled()
    await w.h.provider.remove({ deviceId: need(await w.childId('ep1')) })
    await w.settled()
    expect((await formsOf(w))?.left).toMatchObject([{ refId: '*settings' }])
    w.settingsReadable.current = true
    expect((await previewOf(w, 'ep2')).refusals).toHaveLength(1)
    w.deviceSettings.set(w.parent, {})
    expect((await applyForm(w, 'ep2')).status).toBe('applied')
  })

  it('is kept when the settings of the device cannot be read', async () => {
    const w = await childGone()
    w.deviceSettings.set(w.parent, {})
    w.settingsReadable.current = false
    expect((await previewOf(w, 'ep2')).refusals).toHaveLength(2)
    await w.h.provider.setDeviceForm({ deviceId: w.parent, key: 'container', dryRun: false })
    expect((await formsOf(w))?.left).toHaveLength(2)
  })
})

describe('a setting its integration can never take back', () => {
  it('frees the device when it is removed from it, although its child exists', async () => {
    const w = await keptSettings('container')
    expect((await previewOf(w, 'ep2')).refusals).toHaveLength(2)
    w.deviceSettings.set(w.parent, {})
    expect((await applyForm(w, 'ep2')).status).toBe('applied')
    await w.settled()
    expect(await formsOf(w)).toMatchObject({ current: 'ep2', left: [] })
  })

  it('does not hold the way back up once it is removed, also when the fold recorded it', async () => {
    const w = await foldWorld()
    w.deviceSettings.set(need(await w.childId('ep1')), { invert: true })
    await applyForm(w, 'ep1')
    await w.settled()
    expect(w.deviceSettings.get(w.parent)).toEqual({ invert: true })
    tooOld(w)
    expect((await applyForm(w, 'container')).status).toBe('pending')
    w.deviceSettings.set(w.parent, {})
    ready(w)
    await vi.waitFor(async () => expect((await rowOf(w))['formChange']).toBeNull())
    expect(await formsOf(w)).toMatchObject({ current: 'container', changeable: true, left: [] })
  })
})

describe('a device held by settings of another form', () => {
  it('asks nobody again when it or its child registers, and does when an owner is ready', async () => {
    const w = await keptSettings('ep2')
    await registerParent(w, 'ep2')
    expect((await previewOf(w, 'ep2')).refusals.join()).toContain('settings-held')
    const asked = callsOf(w)
    for (let i = 0; i < 5; i += 1) {
      await registerParent(w, 'ep2')
      await registerRelay(w)
    }
    expect(callsOf(w)).toBe(asked)
    w.deviceSettings.set(w.parent, {})
    ready(w)
    await vi.waitFor(async () => expect((await formsOf(w))?.current).toBe('ep2'))
  })

  it('is judged by a register that declares another form', async () => {
    const w = await foldWorld()
    const lock = need(await w.childId('ep1'))
    w.deviceSettings.set(lock, { invert: true })
    w.automations.push({ id: 'gate', devices: [lock] })
    const gate = w.automations[0]
    // Accepted when judged, refused when moved: the fold stops with the setting on the device.
    w.hook.onRepoint = async (call) => {
      if (gate !== undefined && call.only === undefined) gate.stuck = !call.dryRun
    }
    await registerParent(w, 'ep1')
    tooOld(w)
    await registerParent(w, 'ep2')
    expect((await formsOf(w))?.left.map((ref) => ref.refId)).toContain('invert')
    w.hook.onRepoint = undefined
    if (gate !== undefined) gate.stuck = false
    await registerParent(w, 'ep1')
    expect((await formsOf(w))?.current).toBe('ep1')
  })
})

describe('the preview of the way back', () => {
  it('does not list a setting the fold merged and the device has no more', async () => {
    const w = await foldWorld()
    w.deviceSettings.set(need(await w.childId('ep1')), { invert: true })
    w.deviceSettings.set(w.parent, { invert: false })
    await applyForm(w, 'ep1')
    await w.settled()
    expect(Object((await rowOf(w))['fold']).repointed.references).toMatchObject([
      { refId: 'invert', outcome: 'merged' },
    ])
    expect((await previewOf(w, 'container')).back?.moves).toMatchObject([{ refId: 'invert' }])
    w.deviceSettings.set(w.parent, {})
    expect((await previewOf(w, 'container')).back).toMatchObject({ moves: [], stays: [] })
  })

  it('is not confirmed any more when an owner could not be read since', async () => {
    const { w } = await folded()
    const hook = fakeHook('some-addon')
    hook.answerUse = () => ({ read: 'ok', error: null, references: [] })
    w.hooks.push(hook)
    const { stamp, back } = await previewOf(w, 'container')
    expect(back?.unread).toEqual([])
    hook.answerUse = () => ({ read: 'failed', error: 'its store is broken', references: [] })
    const confirm = { deviceId: w.parent, key: 'container', dryRun: false }
    const result = await w.h.provider.setDeviceForm({ ...confirm, stamp })
    expect(result).toMatchObject({
      status: 'refused',
      refusals: [expect.stringContaining('state-changed')],
      back: { unread: [expect.stringContaining('some-addon')] },
    })
    expect(await formsOf(w)).toMatchObject({ current: 'ep1' })
    // It fails with other words each time: the person has seen all there is to see.
    hook.answerUse = () => ({ read: 'failed', error: 'request 4711 failed', references: [] })
    const again = await w.h.provider.setDeviceForm({ ...confirm, stamp: result.stamp })
    expect(again.status).toBe('applied')
  })
})
