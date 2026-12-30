/**
 * `deviceManager.repointDeviceReferences` — move what refers to device A onto
 * device B before A is removed (planning#1204). Owners answer through their own
 * `repointDeviceReferences`; a provider that cannot answer is NAMED with why and
 * is never read as "nothing to move" (D315, D393).
 */

import type { DeviceRepointInput, DeviceRepointResult } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LINKED_IDS_CONFIG_KEY,
  LINKED_TRACKED_IDS_CONFIG_KEY,
  LINKED_UPDATED_AT_CONFIG_KEY,
} from '../device-linked-devices.js'
import { DEVICE_REPOINT_TIMEOUT_MS, lostSettings } from '../device-repoint.js'
import { asDevice, FakeDevice, fakeHook, registerCamera, setup } from './device-manager-harness.js'

const OWNED: DeviceRepointResult = {
  read: 'ok',
  error: null,
  references: [
    {
      kind: 'automation',
      owner: 'core-blocks',
      refId: 'block-1',
      label: 'Porch light',
      outcome: 'repointed',
      detail: 'target 1 -> 2',
    },
    {
      kind: 'export',
      owner: 'export-hap',
      refId: 'bridge:1',
      label: 'HomeKit bridge Home: Lock',
      outcome: 'repointed',
      detail: 'pairing is new',
    },
    {
      kind: 'automation',
      owner: 'core-blocks',
      refId: 'block-2',
      label: 'Hand written',
      outcome: 'cannot-repoint',
      detail: 'hand-edited code',
    },
  ],
}

describe('repointDeviceReferences', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('merges every owner answer, says how each answered, and reports exports as an identity change', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = OWNED
    const h = await setup({ hooks: [owner] })
    const from = await registerCamera(h, 'provider-rtsp', 'child')
    const to = await registerCamera(h, 'provider-rtsp', 'parent')

    const report = await h.provider.repointDeviceReferences({
      fromDeviceId: from,
      toDeviceId: to,
      dryRun: false,
    })

    expect(owner.repointCalls).toEqual([{ fromDeviceId: from, toDeviceId: to, dryRun: false }])
    expect(report.references.map((r) => r.refId)).toEqual(['block-1', 'bridge:1', 'block-2'])
    expect(report.providers).toContainEqual({ addonId: 'core-blocks', read: 'ok', error: null })
    expect(report.externalIdentityChange).toEqual([
      { owner: 'export-hap', label: 'HomeKit bridge Home: Lock' },
    ])
    expect(report).toMatchObject({ from, to, dryRun: false })
  })

  it('a dry run is passed to the owners as a dry run', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = { read: 'ok', error: null, references: [] }
    const h = await setup({ hooks: [owner] })
    const from = await registerCamera(h, 'provider-rtsp', 'child')
    const to = await registerCamera(h, 'provider-rtsp', 'parent')

    await h.provider.repointDeviceReferences({ fromDeviceId: from, toDeviceId: to, dryRun: true })

    expect(owner.repointCalls[0]?.dryRun).toBe(true)
  })

  it('a provider that throws is failed with its error and the others still answer', async () => {
    const good = fakeHook('core-blocks')
    good.repoint = OWNED
    const broken = fakeHook('export-hap')
    broken.repointThrows = new Error('bridge record unreadable')
    const h = await setup({ hooks: [good, broken] })
    const from = await registerCamera(h, 'provider-rtsp', 'child')
    const to = await registerCamera(h, 'provider-rtsp', 'parent')

    const report = await h.provider.repointDeviceReferences({
      fromDeviceId: from,
      toDeviceId: to,
      dryRun: false,
    })

    expect(report.providers).toContainEqual({
      addonId: 'export-hap',
      read: 'failed',
      error: 'bridge record unreadable',
    })
    expect(report.references).toHaveLength(OWNED.references.length)
  })

  it('a provider that answers read:failed stays failed, never an empty ok', async () => {
    const hook = fakeHook('core-blocks')
    hook.repoint = { read: 'failed', error: 'blocks not loaded', references: [] }
    const h = await setup({ hooks: [hook] })
    const from = await registerCamera(h, 'provider-rtsp', 'child')
    const to = await registerCamera(h, 'provider-rtsp', 'parent')

    const report = await h.provider.repointDeviceReferences({
      fromDeviceId: from,
      toDeviceId: to,
      dryRun: true,
    })

    expect(report.providers).toContainEqual({
      addonId: 'core-blocks',
      read: 'failed',
      error: 'blocks not loaded',
    })
  })

  it('a provider that never answers is failed after the timeout', async () => {
    const hook = fakeHook('slow')
    hook.repointHangs = true
    const h = await setup({ hooks: [hook] })
    const from = await registerCamera(h, 'provider-rtsp', 'child')
    const to = await registerCamera(h, 'provider-rtsp', 'parent')

    const pending = h.provider.repointDeviceReferences({
      fromDeviceId: from,
      toDeviceId: to,
      dryRun: true,
    })
    await vi.advanceTimersByTimeAsync(DEVICE_REPOINT_TIMEOUT_MS + 1)
    const report = await pending

    expect(report.providers).toContainEqual(
      expect.objectContaining({ addonId: 'slow', read: 'failed' }),
    )
  })

  it('a provider without the method is not-implemented', async () => {
    const h = await setup({ hooks: [fakeHook('old-addon')] })
    const from = await registerCamera(h, 'provider-rtsp', 'child')
    const to = await registerCamera(h, 'provider-rtsp', 'parent')

    const report = await h.provider.repointDeviceReferences({
      fromDeviceId: from,
      toDeviceId: to,
      dryRun: true,
    })

    expect(report.providers).toContainEqual({
      addonId: 'old-addon',
      read: 'not-implemented',
      error: null,
    })
  })

  it('re-points a camera linked list through the stamped write, and merges when the target is already there', async () => {
    const h = await setup({ hooks: [] })
    const from = await registerCamera(h, 'provider-rtsp', 'child')
    const to = await registerCamera(h, 'provider-rtsp', 'parent')
    const cam = await registerCamera(h, 'provider-rtsp', 'cam')
    const other = await registerCamera(h, 'provider-rtsp', 'cam-two')
    await h.settings.writeDeviceStore(cam, {
      [LINKED_IDS_CONFIG_KEY]: [from, 9001],
      [LINKED_TRACKED_IDS_CONFIG_KEY]: [from],
      [LINKED_UPDATED_AT_CONFIG_KEY]: 5,
    })
    await h.settings.writeDeviceStore(other, {
      [LINKED_IDS_CONFIG_KEY]: [from, to],
      [LINKED_UPDATED_AT_CONFIG_KEY]: 7,
    })

    const report = await h.provider.repointDeviceReferences({
      fromDeviceId: from,
      toDeviceId: to,
      dryRun: false,
    })

    expect((await h.settings.readDeviceStore(cam))[LINKED_IDS_CONFIG_KEY]).toEqual([to, 9001])
    expect((await h.settings.readDeviceStore(cam))[LINKED_TRACKED_IDS_CONFIG_KEY]).toEqual([to])
    expect((await h.settings.readDeviceStore(cam))[LINKED_UPDATED_AT_CONFIG_KEY]).toBeGreaterThan(5)
    expect((await h.settings.readDeviceStore(other))[LINKED_IDS_CONFIG_KEY]).toEqual([to])
    const own = report.references.filter((r) => r.owner === 'device-manager')
    expect(own.find((r) => r.refId === String(cam))?.outcome).toBe('repointed')
    expect(own.find((r) => r.refId === String(other))?.outcome).toBe('merged')
    expect(report.providers).toContainEqual({ addonId: 'device-manager', read: 'ok', error: null })
  })

  it('a store that cannot be read after earlier writes is failed AND still reports what was moved', async () => {
    const h = await setup({ hooks: [] })
    const from = await registerCamera(h, 'provider-rtsp', 'child')
    const to = await registerCamera(h, 'provider-rtsp', 'parent')
    const cam = await registerCamera(h, 'provider-rtsp', 'cam')
    const other = await registerCamera(h, 'provider-rtsp', 'cam-two')
    await h.settings.writeDeviceStore(cam, { [LINKED_IDS_CONFIG_KEY]: [from] })
    await h.settings.writeDeviceStore(other, { [LINKED_IDS_CONFIG_KEY]: [from] })
    const read = h.settings.readDeviceStore.getMockImplementation()
    h.settings.readDeviceStore.mockImplementation(async (id: number) => {
      if (id === other) throw new Error('store locked')
      return (await read?.(id)) ?? {}
    })

    const report = await h.provider.repointDeviceReferences({
      fromDeviceId: from,
      toDeviceId: to,
      dryRun: false,
    })

    expect(report.providers).toContainEqual({
      addonId: 'device-manager',
      read: 'failed',
      error: 'store locked',
    })
    expect(report.references).toContainEqual(
      expect.objectContaining({ refId: String(cam), outcome: 'repointed' }),
    )
  })

  it('a dry run changes nothing and names what would move', async () => {
    const h = await setup({ hooks: [] })
    const from = await registerCamera(h, 'provider-rtsp', 'child')
    const to = await registerCamera(h, 'provider-rtsp', 'parent')
    const cam = await registerCamera(h, 'provider-rtsp', 'cam')
    await h.settings.writeDeviceStore(cam, { [LINKED_IDS_CONFIG_KEY]: [from] })

    const report = await h.provider.repointDeviceReferences({
      fromDeviceId: from,
      toDeviceId: to,
      dryRun: true,
    })

    expect((await h.settings.readDeviceStore(cam))[LINKED_IDS_CONFIG_KEY]).toEqual([from])
    expect(report.references).toContainEqual(
      expect.objectContaining({ refId: String(cam), outcome: 'would-repoint' }),
    )
  })

  it('clears the parent primary child that names the folded child', async () => {
    const h = await setup({ hooks: [] })
    const parent = await registerCamera(h, 'provider-rtsp', 'parent')
    const childStableId = 'parent-lock'
    const child = new FakeDevice(childStableId)
    h.registry.register('provider-rtsp', asDevice(child))
    await h.provider.allocateDeviceId({ addonId: 'provider-rtsp', stableId: childStableId })
    await h.provider.registerDevice({
      addonId: 'provider-rtsp',
      stableId: childStableId,
      id: child.id,
      type: 'lock',
      name: childStableId,
      parentDeviceId: parent,
      config: {},
    })
    await h.provider.setPrimaryChildEntityId({
      deviceId: parent,
      primaryChildEntityId: childStableId,
    })

    const dry = await h.provider.repointDeviceReferences({
      fromDeviceId: child.id,
      toDeviceId: parent,
      dryRun: true,
    })
    expect((await h.provider.getDevice({ deviceId: parent }))?.primaryChildEntityId).toBe(
      childStableId,
    )
    expect(dry.references).toContainEqual(
      expect.objectContaining({ refId: String(parent), outcome: 'would-repoint' }),
    )

    await h.provider.repointDeviceReferences({
      fromDeviceId: child.id,
      toDeviceId: parent,
      dryRun: false,
    })

    expect(
      (await h.provider.getDevice({ deviceId: parent }))?.primaryChildEntityId ?? null,
    ).toBeNull()
  })

  // The selection is the hub's own (the fold asks for it): the public method does not list `only`.
  describe('a selection', () => {
    const only = {
      refs: [{ owner: 'core-blocks', kind: 'automation' as const, refId: 'block-1' }],
      recordedFor: 9,
    }

    it('an owner that could not read is failed, not one that cannot select: it is asked again', async () => {
      const hook = fakeHook('core-blocks')
      hook.repoint = { read: 'failed', error: 'blocks not loaded', references: [] }
      const h = await setup({ hooks: [hook] })
      const from = await registerCamera(h, 'provider-rtsp', 'parent')
      const to = await registerCamera(h, 'provider-rtsp', 'child')
      const input: DeviceRepointInput = {
        fromDeviceId: from,
        toDeviceId: to,
        dryRun: false,
        only,
      }
      const report = await h.provider.repointDeviceReferences(input)
      expect(report.providers).toContainEqual({
        addonId: 'core-blocks',
        read: 'failed',
        error: 'blocks not loaded',
      })
      expect(hook.repointCalls.map((c) => c.dryRun)).toEqual([true])
    })

    it('an owner that does not honour it is never asked to write, and an unnamed owner is not asked', async () => {
      const old = fakeHook('core-blocks')
      old.repoint = OWNED
      const unnamed = fakeHook('export-hap')
      unnamed.repoint = OWNED
      const h = await setup({ hooks: [old, unnamed] })
      const from = await registerCamera(h, 'provider-rtsp', 'parent')
      const to = await registerCamera(h, 'provider-rtsp', 'child')
      const input: DeviceRepointInput = {
        fromDeviceId: from,
        toDeviceId: to,
        dryRun: false,
        only,
      }
      const report = await h.provider.repointDeviceReferences(input)
      expect(old.repointCalls.map((c) => c.dryRun)).toEqual([true])
      expect(unnamed.repointCalls).toEqual([])
      expect(report.providers).toContainEqual({
        addonId: 'core-blocks',
        read: 'not-implemented',
        error: null,
      })
    })

    it('moves back only the recorded camera list, and the primary child the fold cleared', async () => {
      const h = await setup({ hooks: [] })
      const parent = await registerCamera(h, 'provider-rtsp', 'parent')
      const child = await registerCamera(h, 'provider-rtsp', 'parent-lock')
      const recorded = await registerCamera(h, 'provider-rtsp', 'cam')
      const own = await registerCamera(h, 'provider-rtsp', 'cam-two')
      for (const cam of [recorded, own]) {
        await h.settings.writeDeviceStore(cam, { [LINKED_IDS_CONFIG_KEY]: [parent] })
      }
      const input: DeviceRepointInput = {
        fromDeviceId: parent,
        toDeviceId: child,
        dryRun: false,
        only: {
          refs: [
            { owner: 'device-manager', kind: 'device-link', refId: String(recorded) },
            { owner: 'device-manager', kind: 'device-link', refId: String(parent) },
          ],
          recordedFor: 9,
        },
      }
      const report = await h.provider.repointDeviceReferences(input)
      expect(report.references.map((r) => r.refId).sort()).toEqual(
        [String(recorded), String(parent)].sort(),
      )
      expect((await h.settings.readDeviceStore(recorded))[LINKED_IDS_CONFIG_KEY]).toEqual([child])
      expect((await h.settings.readDeviceStore(own))[LINKED_IDS_CONFIG_KEY]).toEqual([parent])
      expect((await h.provider.getDevice({ deviceId: parent }))?.primaryChildEntityId).toBe(
        'parent-lock',
      )
    })
  })

  it('refuses to re-point a device onto itself', async () => {
    const h = await setup({ hooks: [] })
    const id = await registerCamera(h, 'provider-rtsp', 'cam')
    await expect(
      h.provider.repointDeviceReferences({ fromDeviceId: id, toDeviceId: id, dryRun: true }),
    ).rejects.toThrow(/itself/)
  })
})

describe('settingsLost', () => {
  it('names each addon holding a per-device scope of the source, once, and no other device', async () => {
    const access = {
      list: async () => [
        { deviceId: 5, addonId: 'export-hap' },
        { deviceId: 5, addonId: 'export-hap' },
        { deviceId: 5, addonId: 'lock-guest-access' },
        { deviceId: 6, addonId: 'unrelated' },
      ],
      keys: async () => [],
      clear: async () => 0,
    }
    expect(await lostSettings(access, 5)).toEqual(['export-hap', 'lock-guest-access'])
    expect(await lostSettings(access, 7)).toEqual([])
  })

  it('an unreachable store is unknown, never an empty list', async () => {
    expect(await lostSettings(undefined, 5)).toEqual([
      'unknown: the settings store is not reachable',
    ])
  })
})
