/**
 * `deviceManager.applyContainerFold` (planning#1204): a container the provider
 * declared foldable becomes the device it wraps. The references of the child
 * move onto the parent BEFORE the child is removed, the fold is recorded where a
 * provider restart cannot undo it, and a crash anywhere resumes on the next run.
 */
import { type ContainerFoldReport, DeviceType, type DeviceRepointResult } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  asDevice,
  FakeDevice,
  type FakeHook,
  fakeHook,
  type Harness,
  setup,
} from './device-manager-harness.js'

const ADDON = 'provider-matter'

const MOVED: DeviceRepointResult = {
  read: 'ok',
  error: null,
  references: [
    {
      kind: 'automation',
      owner: 'core-blocks',
      refId: 'block-1',
      label: 'Porch light',
      outcome: 'repointed',
      detail: 'target moved',
    },
  ],
}

const HAND_EDITED: DeviceRepointResult = {
  read: 'ok',
  error: null,
  references: [
    {
      kind: 'automation',
      owner: 'core-blocks',
      refId: 'block-9',
      label: 'Hand written',
      outcome: 'cannot-repoint',
      detail: 'hand-edited code',
    },
  ],
}

interface Pair {
  readonly parent: number
  readonly child: number
  readonly childDevice: FakeDevice
}

async function registerParent(h: Harness, type: string = 'container'): Promise<number> {
  const dev = new FakeDevice('node-1')
  dev.type = type
  h.registry.register(ADDON, asDevice(dev))
  await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'node-1' })
  await h.provider.registerDevice({
    addonId: ADDON,
    stableId: 'node-1',
    id: dev.id,
    type,
    name: 'Door node',
    parentDeviceId: null,
    config: {},
    fold: { type: DeviceType.Lock, primaryChildKey: 'ep1' },
  })
  return dev.id
}

async function pair(h: Harness): Promise<Pair> {
  const parent = await registerParent(h)
  const childDevice = new FakeDevice('node-1-ep1')
  childDevice.parentDeviceId = parent
  childDevice.type = 'lock'
  h.registry.register(ADDON, asDevice(childDevice))
  await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'node-1-ep1' })
  await h.provider.registerDevice({
    addonId: ADDON,
    stableId: 'node-1-ep1',
    id: childDevice.id,
    type: 'lock',
    name: 'Lock',
    parentDeviceId: parent,
    config: {},
  })
  await h.provider.setLinkDeviceId({
    deviceId: childDevice.id,
    linkDeviceId: parent,
  })
  return { parent, child: childDevice.id, childDevice }
}

async function fixture(owner?: FakeHook): Promise<{ h: Harness } & Pair> {
  const hook = owner ?? fakeHook('core-blocks')
  if (owner === undefined) hook.repoint = MOVED
  const h = await setup({ hooks: [hook], reloadableProviders: [ADDON] })
  return { h, ...(await pair(h)) }
}

const metaOf = (h: Harness, deviceId: number) => h.provider.loadMeta({ deviceId })

describe('applyContainerFold', () => {
  it('a dry run reports the re-point and changes nothing', async () => {
    const { h, parent, child } = await fixture()

    const report = await h.provider.applyContainerFold({
      deviceId: parent,
      dryRun: true,
    })

    expect(report).toMatchObject({
      status: 'dry-run',
      childDeviceId: child,
      refusals: [],
    })
    expect(report.repoint?.references.map((r) => r.refId)).toEqual(['block-1'])
    expect(await metaOf(h, child)).not.toBeNull()
    expect((await metaOf(h, parent))?.fold?.appliedAt).toBeUndefined()
    expect((await metaOf(h, parent))?.foldedChildKeys).toBeUndefined()
    expect(h.reloadCalls).toEqual([])
    expect(await h.provider.listDeletedSince({ sinceMs: 0 })).toEqual([])
  })

  it('applies: re-points BEFORE the child is removed, records the fold, tombstones the child, reloads the parent', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = MOVED
    const repointsWhenRemoved: number[] = []
    const push = owner.calls.push.bind(owner.calls)
    vi.spyOn(owner.calls, 'push').mockImplementation((...items) => {
      repointsWhenRemoved.push(owner.repointCalls.filter((c) => !c.dryRun).length)
      return push(...items)
    })
    const { h, parent, child } = await fixture(owner)

    const report = await h.provider.applyContainerFold({
      deviceId: parent,
      dryRun: false,
    })

    expect(repointsWhenRemoved).toEqual([1])
    expect(owner.repointCalls.map((c) => c.dryRun)).toEqual([true, false])
    const meta = await metaOf(h, parent)
    expect(meta?.fold?.appliedAt).toEqual(expect.any(Number))
    expect(meta?.foldedChildKeys).toEqual(['ep1'])
    expect(await metaOf(h, child)).toBeNull()
    expect((await h.provider.listDeletedSince({ sinceMs: 0 })).map((t) => t.deviceId)).toEqual([
      child,
    ])
    expect(h.reloadCalls).toEqual([{ addonId: ADDON, stableId: 'node-1' }])
    // The fake provider still builds a container: an older build reports it, never claims the type.
    expect(report).toMatchObject({
      status: 'reload-pending',
      typeMatches: false,
      childDeviceId: child,
    })
  })

  it('reports applied once the provider builds the declared type, and a second run is a no-op', async () => {
    const { h, parent, child } = await fixture()
    await h.provider.applyContainerFold({ deviceId: parent, dryRun: false })
    // What the reloaded provider does: it registers as the declared type.
    await h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1',
      id: parent,
      type: 'lock',
      name: 'Door node',
      parentDeviceId: null,
      config: {},
      fold: { type: DeviceType.Lock, primaryChildKey: 'ep1' },
    })
    const reloads = h.reloadCalls.length

    const again: ContainerFoldReport = await h.provider.applyContainerFold({
      deviceId: parent,
      dryRun: false,
    })

    expect(again).toMatchObject({
      status: 'already-applied',
      typeMatches: true,
      childDeviceId: null,
    })
    expect(h.reloadCalls).toHaveLength(reloads)
    expect(await metaOf(h, child)).toBeNull()
  })

  it('a register keeps appliedAt, and a changed declaration lands without clearing it', async () => {
    const { h, parent } = await fixture()
    await h.provider.applyContainerFold({ deviceId: parent, dryRun: false })
    const appliedAt = (await metaOf(h, parent))?.fold?.appliedAt

    await h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1',
      id: parent,
      type: 'lock',
      name: 'Door node',
      parentDeviceId: null,
      config: {},
      fold: { type: DeviceType.Lock, primaryChildKey: 'ep2' },
    })

    const fold = (await metaOf(h, parent))?.fold
    expect(appliedAt).toEqual(expect.any(Number))
    expect(fold).toEqual({
      type: DeviceType.Lock,
      primaryChildKey: 'ep2',
      appliedAt,
    })
  })

  it.each([
    true,
    false,
  ])('refuses, dry run %s, when the child has children of its own', async (dryRun) => {
    const { h, parent, child } = await fixture()
    const grand = new FakeDevice('node-1-ep1-sub')
    grand.parentDeviceId = child
    h.registry.register(ADDON, asDevice(grand))
    await h.provider.allocateDeviceId({
      addonId: ADDON,
      stableId: 'node-1-ep1-sub',
    })
    await h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1-ep1-sub',
      id: grand.id,
      type: 'sensor',
      name: 'Sub',
      parentDeviceId: child,
      config: {},
    })

    const report = await h.provider.applyContainerFold({
      deviceId: parent,
      dryRun,
    })

    expect(report.status).toBe(dryRun ? 'dry-run' : 'refused')
    expect(report.refusals.join(' ')).toContain('child-has-children')
    expect(await metaOf(h, child)).not.toBeNull()
    expect(await metaOf(h, grand.id)).not.toBeNull()
    expect((await metaOf(h, parent))?.foldedChildKeys).toBeUndefined()
  })

  it('refuses and keeps the child when a required owner cannot re-point', async () => {
    const owner = fakeHook('core-blocks') // no repoint method: not-implemented
    const { h, parent, child } = await fixture(owner)

    const report = await h.provider.applyContainerFold({
      deviceId: parent,
      dryRun: false,
    })

    expect(report.status).toBe('refused')
    expect(report.refusals.join(' ')).toContain('core-blocks')
    expect(await metaOf(h, child)).not.toBeNull()
    expect((await metaOf(h, parent))?.fold?.appliedAt).toBeUndefined()
    expect(owner.repointCalls.every((c) => c.dryRun)).toBe(true)
  })

  it('refuses and keeps the child when the matter-broker cannot re-point its settings', async () => {
    const owner = fakeHook('matter-broker') // no repoint method: not-implemented
    const { h, parent, child } = await fixture(owner)

    const report = await h.provider.applyContainerFold({ deviceId: parent, dryRun: false })

    expect(report.status).toBe('refused')
    expect(report.refusals.join(' ')).toContain('matter-broker')
    expect(await metaOf(h, child)).not.toBeNull()
  })

  it('refuses a reference that cannot be re-pointed until the operator accepts it', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = HAND_EDITED
    const { h, parent, child } = await fixture(owner)

    const refused = await h.provider.applyContainerFold({
      deviceId: parent,
      dryRun: false,
    })
    expect(refused.status).toBe('refused')
    expect(refused.refusals.join(' ')).toContain('block-9')
    expect(await metaOf(h, child)).not.toBeNull()

    const accepted = await h.provider.applyContainerFold({
      deviceId: parent,
      dryRun: false,
      acceptRefIds: ['block-9'],
    })
    expect(accepted.status).not.toBe('refused')
    expect(await metaOf(h, child)).toBeNull()
  })

  it('resumes after a crash between the re-point and the removal', async () => {
    const { h, parent, child, childDevice } = await fixture()
    childDevice.removeDevice.mockRejectedValueOnce(new Error('runner gone'))

    await expect(
      h.provider.applyContainerFold({ deviceId: parent, dryRun: false }),
    ).rejects.toThrow()
    // Re-pointed and recorded, the child still there: the state a crash leaves.
    const crashed = await metaOf(h, parent)
    expect(crashed?.foldedChildKeys).toEqual(['ep1'])
    const appliedAt = crashed?.fold?.appliedAt
    expect(await metaOf(h, child)).not.toBeNull()

    const resumed = await h.provider.applyContainerFold({
      deviceId: parent,
      dryRun: false,
    })

    expect(resumed.childDeviceId).toBe(child)
    expect(await metaOf(h, child)).toBeNull()
    expect((await metaOf(h, parent))?.fold?.appliedAt).toBe(appliedAt)
    expect((await metaOf(h, parent))?.foldedChildKeys).toEqual(['ep1'])
  })

  it('refuses a device whose provider declared no fold', async () => {
    const { h } = await fixture()
    const plain = new FakeDevice('plain')
    h.registry.register(ADDON, asDevice(plain))
    await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'plain' })
    await h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'plain',
      id: plain.id,
      type: 'container',
      name: 'Plain',
      parentDeviceId: null,
      config: {},
    })

    const report = await h.provider.applyContainerFold({
      deviceId: plain.id,
      dryRun: false,
    })

    expect(report.status).toBe('refused')
    expect(report.declaredType).toBeNull()
  })
})
