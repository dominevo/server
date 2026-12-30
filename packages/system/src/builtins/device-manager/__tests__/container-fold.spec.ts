/**
 * The automatic container fold (planning#1204): a container the provider
 * declared foldable becomes the device it wraps, by itself, when a dry run of the
 * re-point is clean. The references of the child move onto the parent BEFORE the
 * child is removed, the fold is recorded where a provider restart cannot undo it,
 * and a crash anywhere resumes on the next register. A run that is not clean
 * changes nothing and warns once per set of blockers.
 */
import { DeviceType, type DeviceRepointResult } from '@dominevo/types'
import { describe, expect, it, type Mock, vi } from 'vitest'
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

const FOLD = { type: DeviceType.Lock, primaryChildKey: 'ep1' } as const

function registerNode(h: Harness, id: number, withFold: boolean, type = 'container') {
  return h.provider.registerDevice({
    addonId: ADDON,
    stableId: 'node-1',
    id,
    type,
    name: 'Door node',
    parentDeviceId: null,
    config: {},
    ...(withFold ? { fold: FOLD } : {}),
  })
}

/** A parent that exists already (a node adopted before its provider declared a fold), then declares one. */
async function registerParent(h: Harness): Promise<number> {
  const dev = new FakeDevice('node-1')
  dev.type = 'container'
  h.registry.register(ADDON, asDevice(dev))
  await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'node-1' })
  await registerNode(h, dev.id, false)
  await registerNode(h, dev.id, true)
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

async function fixture(owner?: FakeHook): Promise<{ h: Harness; hook: FakeHook } & Pair> {
  const hook = owner ?? fakeHook('core-blocks')
  if (owner === undefined) hook.repoint = MOVED
  const h = await setup({ hooks: [hook], reloadableProviders: [ADDON] })
  return { h, hook, ...(await pair(h)) }
}

const metaOf = (h: Harness, deviceId: number) => h.provider.loadMeta({ deviceId })

const warnsOf = (h: Harness, parent: number): unknown[][] =>
  (h.logger.warn as Mock).mock.calls.filter(
    (call) =>
      String(call[0]).startsWith('container fold not applied') &&
      (call[1] as { tags?: { deviceId?: number } } | undefined)?.tags?.deviceId === parent,
  )

/** A parent's next register: the trigger a retry rides on. */
const registerAgain = (h: Harness, parent: number) => registerNode(h, parent, true)

describe('container fold, automatic', () => {
  it('a clean dry run is applied by itself: re-pointed BEFORE the child is removed, recorded, child tombstoned, parent reloaded', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = MOVED
    const repointsWhenRemoved: number[] = []
    const push = owner.calls.push.bind(owner.calls)
    vi.spyOn(owner.calls, 'push').mockImplementation((...items) => {
      repointsWhenRemoved.push(owner.repointCalls.filter((c) => !c.dryRun).length)
      return push(...items)
    })
    const { h, parent, child } = await fixture(owner)

    await vi.waitFor(async () => expect(await metaOf(h, child)).toBeNull())

    expect(repointsWhenRemoved).toEqual([1])
    expect(owner.repointCalls.map((c) => c.dryRun)).toEqual([true, false])
    // The owners judge what they rewrite against the declared post-fold type, dry run and write alike.
    expect(owner.repointCalls.map((c) => c.targetBecomes)).toEqual([FOLD.type, FOLD.type])
    const meta = await metaOf(h, parent)
    expect(meta?.fold?.appliedAt).toEqual(expect.any(Number))
    expect(meta?.foldedChildKeys).toEqual(['ep1'])
    expect((await h.provider.listDeletedSince({ sinceMs: 0 })).map((t) => t.deviceId)).toEqual([
      child,
    ])
    await vi.waitFor(() => expect(h.reloadCalls).toEqual([{ addonId: ADDON, stableId: 'node-1' }]))
    expect(warnsOf(h, parent)).toEqual([])
  })

  it("the parent takes the child's room, operator name and icon when it has none of its own, and keeps what it has", async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = HAND_EDITED
    const h = await setup({ hooks: [owner], reloadableProviders: [ADDON] })
    const parent = await registerParent(h)
    const childDevice = new FakeDevice('node-1-ep1')
    childDevice.parentDeviceId = parent
    childDevice.type = 'lock'
    h.registry.register(ADDON, asDevice(childDevice))
    await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'node-1-ep1' })
    // The fold is declared, but the child registers last: its own room, name and icon are set first.
    await h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1-ep1',
      id: childDevice.id,
      type: 'lock',
      name: 'Lock',
      parentDeviceId: parent,
      config: {},
    })
    await h.provider.setLocation({ deviceId: childDevice.id, location: 'Hall' })
    await h.provider.setName({ deviceId: childDevice.id, name: 'Front door' })
    await h.provider.setDisplay({ deviceId: childDevice.id, display: { icon: 'door-open' } })
    await h.provider.setTileChoice({
      deviceId: childDevice.id,
      tileChoice: { primaryValue: 'measurement:power' },
    })
    await h.provider.setLinkDeviceId({ deviceId: childDevice.id, linkDeviceId: parent })

    // Held back until the child is set up, so the fold runs on a settled pair.
    owner.repoint = MOVED
    await registerAgain(h, parent)
    await vi.waitFor(async () => expect(await metaOf(h, childDevice.id)).toBeNull())

    const meta = await metaOf(h, parent)
    expect(meta?.location).toBe('Hall')
    expect(meta?.name).toBe('Front door')
    expect(meta?.userNamed).toBe(true)
    expect((await h.provider.getDevice({ deviceId: parent }))?.display?.icon).toBe('door-open')
    expect((await h.provider.getDevice({ deviceId: parent }))?.tileChoice).toEqual({
      primaryValue: 'measurement:power',
    })
  })

  it('the parent keeps its own room and operator name when the child has others', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = HAND_EDITED
    const h = await setup({ hooks: [owner], reloadableProviders: [ADDON] })
    const parent = await registerParent(h)
    await h.provider.setLocation({ deviceId: parent, location: 'Garage' })
    await h.provider.setName({ deviceId: parent, name: 'Side door' })
    await h.provider.setTileChoice({ deviceId: parent, tileChoice: { primaryControl: 'lock' } })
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
    await h.provider.setLocation({ deviceId: childDevice.id, location: 'Hall' })
    await h.provider.setName({ deviceId: childDevice.id, name: 'Front door' })
    await h.provider.setTileChoice({
      deviceId: childDevice.id,
      tileChoice: { primaryValue: 'measurement:power' },
    })
    await h.provider.setLinkDeviceId({ deviceId: childDevice.id, linkDeviceId: parent })

    // Held back until the child is set up, so the fold runs on a settled pair.
    owner.repoint = MOVED
    await registerAgain(h, parent)
    await vi.waitFor(async () => expect(await metaOf(h, childDevice.id)).toBeNull())

    const meta = await metaOf(h, parent)
    expect(meta?.location).toBe('Garage')
    expect(meta?.name).toBe('Side door')
    expect((await h.provider.getDevice({ deviceId: parent }))?.tileChoice).toEqual({
      primaryControl: 'lock',
    })
  })

  it('a blocked fold applies nothing, warns once naming the blocker, and keeps the child', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = HAND_EDITED
    const { h, parent, child } = await fixture(owner)

    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))

    const [, extras] = warnsOf(h, parent)[0] ?? []
    expect(extras).toMatchObject({
      tags: { deviceId: parent },
      meta: {
        childDeviceId: child,
        blockedBy: [{ code: 'thing-not-taken', thing: { refId: 'block-9' } }],
      },
    })
    expect(await metaOf(h, child)).not.toBeNull()
    expect((await metaOf(h, parent))?.fold?.appliedAt).toBeUndefined()
    expect((await metaOf(h, parent))?.foldedChildKeys).toBeUndefined()
    expect(owner.repointCalls.every((c) => c.dryRun)).toBe(true)
    expect(h.reloadCalls).toEqual([])
  })

  it('the same blockers on the next pass do not warn again; a changed set does', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = HAND_EDITED
    const { h, parent } = await fixture(owner)
    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))

    const before = owner.repointCalls.length
    await registerAgain(h, parent)
    await vi.waitFor(() => expect(owner.repointCalls.length).toBeGreaterThan(before))
    // The pass ran (it asked the owner again) and stayed quiet.
    expect(warnsOf(h, parent)).toHaveLength(1)

    owner.repoint = {
      ...HAND_EDITED,
      references: [{ ...HAND_EDITED.references[0]!, refId: 'block-10', label: 'Another one' }],
    }
    await registerAgain(h, parent)
    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(2))
  })

  it('a blocked fold is retried by the next register and applies once the block is gone', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = HAND_EDITED
    const { h, parent, child } = await fixture(owner)
    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))

    owner.repoint = MOVED
    await registerAgain(h, parent)

    await vi.waitFor(async () => expect(await metaOf(h, child)).toBeNull())
    expect((await metaOf(h, parent))?.foldedChildKeys).toEqual(['ep1'])
    // Applied: the warning set is forgotten, a later block would warn again.
    expect(warnsOf(h, parent)).toHaveLength(1)
  })

  it('an applied fold is never run again by a register, and stays frozen', async () => {
    const { h, hook: owner, parent, child } = await fixture()
    await vi.waitFor(async () => expect(await metaOf(h, child)).toBeNull())
    await vi.waitFor(() => expect(h.reloadCalls).toHaveLength(1))
    const applied = (await metaOf(h, parent))?.fold
    const repoints = owner.repointCalls.length

    // The reloaded provider registers as the declared type, and another endpoint now qualifies.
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
    await registerNode(h, parent, true, 'lock')
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(applied?.appliedAt).toEqual(expect.any(Number))
    expect((await metaOf(h, parent))?.fold).toEqual(applied)
    expect(owner.repointCalls.length).toBe(repoints)
    expect(h.reloadCalls).toHaveLength(1)
  })

  it('an older provider that keeps building the container is reloaded once, not in a loop', async () => {
    const { h, parent, child } = await fixture()
    await vi.waitFor(async () => expect(await metaOf(h, child)).toBeNull())
    await vi.waitFor(() => expect(h.reloadCalls).toHaveLength(1))

    // The reload registers it again, still a container.
    await registerNode(h, parent, true)
    await registerNode(h, parent, true)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(h.reloadCalls).toHaveLength(1)
  })

  it('a child with children of its own blocks the fold', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = MOVED
    const h = await setup({ hooks: [owner], reloadableProviders: [ADDON] })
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
    const grand = new FakeDevice('node-1-ep1-sub')
    grand.parentDeviceId = childDevice.id
    h.registry.register(ADDON, asDevice(grand))
    await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'node-1-ep1-sub' })
    await h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1-ep1-sub',
      id: grand.id,
      type: 'sensor',
      name: 'Sub',
      parentDeviceId: childDevice.id,
      config: {},
    })
    await h.provider.setLinkDeviceId({ deviceId: childDevice.id, linkDeviceId: parent })

    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))

    expect(JSON.stringify(warnsOf(h, parent)[0]?.[1])).toContain('part-has-parts')
    expect(await metaOf(h, childDevice.id)).not.toBeNull()
    expect(await metaOf(h, grand.id)).not.toBeNull()
    expect((await metaOf(h, parent))?.foldedChildKeys).toBeUndefined()
  })

  it('a required owner that cannot re-point blocks the fold', async () => {
    const owner = fakeHook('core-blocks') // no repoint method: not-implemented
    const { h, parent, child } = await fixture(owner)

    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))

    expect(JSON.stringify(warnsOf(h, parent)[0]?.[1])).toContain('core-blocks')
    expect(await metaOf(h, child)).not.toBeNull()
    expect((await metaOf(h, parent))?.fold?.appliedAt).toBeUndefined()
    expect(owner.repointCalls.every((c) => c.dryRun)).toBe(true)
  })

  it('the matter-broker that cannot re-point its settings blocks the fold', async () => {
    const owner = fakeHook('matter-broker')
    const { h, parent, child } = await fixture(owner)

    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))

    expect(JSON.stringify(warnsOf(h, parent)[0]?.[1])).toContain('matter-broker')
    expect(await metaOf(h, child)).not.toBeNull()
  })

  it('the provider-homematic that cannot re-point its settings blocks the fold', async () => {
    const owner = fakeHook('provider-homematic')
    const { h, parent, child } = await fixture(owner)

    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))

    expect(JSON.stringify(warnsOf(h, parent)[0]?.[1])).toContain('provider-homematic')
    expect(await metaOf(h, child)).not.toBeNull()
  })

  it('resumes after a crash between the re-point and the removal, on the next register', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = MOVED
    const h = await setup({ hooks: [owner], reloadableProviders: [ADDON] })
    const parent = await registerParent(h)
    const childDevice = new FakeDevice('node-1-ep1')
    childDevice.parentDeviceId = parent
    childDevice.type = 'lock'
    childDevice.removeDevice.mockRejectedValue(new Error('runner gone'))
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
    await h.provider.setLinkDeviceId({ deviceId: childDevice.id, linkDeviceId: parent })

    // Re-pointed and recorded, the child still there: the state a crash leaves.
    await vi.waitFor(() =>
      expect(h.logger.error).toHaveBeenCalledWith(
        'container fold: the pass failed, the next register retries it',
        expect.objectContaining({ tags: { deviceId: parent } }),
      ),
    )
    expect((await metaOf(h, parent))?.foldedChildKeys).toEqual(['ep1'])
    const appliedAt = (await metaOf(h, parent))?.fold?.appliedAt
    expect(await metaOf(h, childDevice.id)).not.toBeNull()

    childDevice.removeDevice.mockResolvedValue(undefined)
    await registerAgain(h, parent)

    await vi.waitFor(async () => expect(await metaOf(h, childDevice.id)).toBeNull())
    expect((await metaOf(h, parent))?.fold?.appliedAt).toBe(appliedAt)
    expect((await metaOf(h, parent))?.foldedChildKeys).toEqual(['ep1'])
  })

  it('a device whose provider declared no fold is left alone', async () => {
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
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect((await metaOf(h, plain.id))?.fold).toBeUndefined()
    expect(warnsOf(h, plain.id)).toEqual([])
  })

  it('a node declared foldable at its FIRST register is folded before any child exists', async () => {
    const h = await setup({ hooks: [fakeHook('core-blocks')], reloadableProviders: [ADDON] })
    const dev = new FakeDevice('node-1')
    dev.type = 'container'
    h.registry.register(ADDON, asDevice(dev))
    await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'node-1' })

    await registerNode(h, dev.id, true)

    // Stamped inside the register itself: the spawn that follows reads the key and builds no child.
    const meta = await metaOf(h, dev.id)
    expect(meta?.fold?.appliedAt).toEqual(expect.any(Number))
    expect(meta?.foldedChildKeys).toEqual(['ep1'])
    await vi.waitFor(() => expect(h.reloadCalls).toEqual([{ addonId: ADDON, stableId: 'node-1' }]))
  })

  it('a required owner that is installed but not registered yet blocks the fold; its registration applies it', async () => {
    const core = fakeHook('core-blocks')
    core.repoint = MOVED
    const hooks: FakeHook[] = [core]
    const h = await setup({ hooks, installedAddons: ['export-hap'], reloadableProviders: [ADDON] })
    const { parent, child } = await pair(h)

    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))
    expect(JSON.stringify(warnsOf(h, parent)[0]?.[1])).toContain(
      '"code":"owner-not-ready","owner":"export-hap"',
    )
    expect(await metaOf(h, child)).not.toBeNull()
    expect(core.repointCalls.every((c) => c.dryRun)).toBe(true)
    expect(h.reloadCalls).toEqual([])

    // The owner comes up: its readiness is the retry, no register and no timer.
    const hap = fakeHook('export-hap')
    hap.repoint = { read: 'ok', error: null, references: [] }
    hooks.push(hap)
    h.emitBusEvent('system.ready-state', { capName: 'device-removal-hook', state: 'ready' })

    await vi.waitFor(async () => expect(await metaOf(h, child)).toBeNull())
    expect(hap.repointCalls.map((c) => c.dryRun)).toEqual([true, false])
    expect((await metaOf(h, parent))?.foldedChildKeys).toEqual(['ep1'])
  })

  it('an owner that answered failed (its store was not ready) is retried when the owner becomes ready, not at the next boot', async () => {
    const core = fakeHook('core-blocks')
    core.repoint = MOVED
    core.repointThrows = new Error('the template store is not ready yet')
    const h = await setup({ hooks: [core], reloadableProviders: [ADDON] })
    const { parent, child } = await pair(h)

    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))
    expect(JSON.stringify(warnsOf(h, parent)[0]?.[1])).toContain(
      '"code":"owner-failed","owner":"core-blocks"',
    )
    expect(await metaOf(h, child)).not.toBeNull()

    core.repointThrows = undefined
    h.emitBusEvent('system.ready-state', { capName: 'device-removal-hook', state: 'ready' })

    await vi.waitFor(async () => expect(await metaOf(h, child)).toBeNull())
    expect(core.repointCalls.map((c) => c.dryRun)).toContain(false)
  })

  it('a fold that stops half way ends by itself, also when no owner says it is ready again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
    try {
      const core = fakeHook('core-blocks')
      let moved = false
      core.answerRepoint = (call) => {
        if (moved) return { read: 'ok', error: null, references: [] }
        moved = !call.dryRun
        return MOVED
      }
      const hap = fakeHook('export-hap')
      let writable = false
      hap.answerRepoint = (call) => {
        if (!call.dryRun && !writable) throw new Error('the pairing store is closed')
        return { read: 'ok', error: null, references: [] }
      }
      const h = await setup({ hooks: [core, hap], reloadableProviders: [ADDON] })
      const { parent, child } = await pair(h)
      await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))
      expect(String(warnsOf(h, parent)[0]?.[0])).toContain('stopped half way')

      // The first try finds the store still closed, the second does not.
      await vi.advanceTimersByTimeAsync(35_000)
      expect(await metaOf(h, child)).not.toBeNull()
      writable = true
      await vi.advanceTimersByTimeAsync(65_000)
      await vi.waitFor(async () => expect(await metaOf(h, child)).toBeNull())
    } finally {
      vi.useRealTimers()
    }
  })

  it('a fold that stops half way keeps the child and says so; the owner becoming ready finishes it, and nothing that moved is lost', async () => {
    const core = fakeHook('core-blocks')
    const nothing: DeviceRepointResult = { read: 'ok', error: null, references: [] }
    // What moved in the first run no longer names the child in the second.
    let moved = false
    core.answerRepoint = (call) => {
      if (moved) return nothing
      moved = !call.dryRun
      return MOVED
    }
    const hap = fakeHook('export-hap')
    let writable = false
    hap.answerRepoint = (call) => {
      // The dry run is clean: only the write finds its store closed.
      if (!call.dryRun && !writable) throw new Error('the pairing store is closed')
      return nothing
    }
    const h = await setup({ hooks: [core, hap], reloadableProviders: [ADDON] })
    const { parent, child } = await pair(h)

    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))
    const said = JSON.stringify(warnsOf(h, parent)[0]?.[1])
    expect(said).toContain('"code":"fold-incomplete"')
    expect(said).toContain('"code":"owner-failed","owner":"export-hap"')
    expect(moved).toBe(true)
    expect(await metaOf(h, child)).not.toBeNull()
    expect((await metaOf(h, parent))?.fold?.appliedAt).toBeUndefined()
    expect((await metaOf(h, parent))?.foldedChildKeys ?? []).toEqual([])
    expect(h.reloadCalls).toEqual([])

    writable = true
    h.emitBusEvent('system.ready-state', { capName: 'device-removal-hook', state: 'ready' })

    await vi.waitFor(async () => expect(await metaOf(h, child)).toBeNull())
    const meta = await metaOf(h, parent)
    expect(meta?.fold?.appliedAt).toEqual(expect.any(Number))
    expect(meta?.foldedChildKeys).toEqual(['ep1'])
    expect(JSON.stringify(meta)).toContain('"refId":"block-1"')
    await vi.waitFor(() => expect(h.reloadCalls).toHaveLength(1))
  })

  it('another capability becoming ready does not re-judge a parent that waits for an owner', async () => {
    const core = fakeHook('core-blocks')
    core.repoint = MOVED
    const h = await setup({
      hooks: [core],
      installedAddons: ['export-hap'],
      reloadableProviders: [ADDON],
    })
    const { parent } = await pair(h)
    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))
    const asked = core.repointCalls.length

    h.emitBusEvent('system.ready-state', { capName: 'some-other-cap', state: 'ready' })
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(core.repointCalls.length).toBe(asked)
  })

  it('settings of the child that could not be listed block the fold: unknown is not nothing', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = MOVED
    const h = await setup({ hooks: [owner], reloadableProviders: [ADDON] })
    const real = h.settingsStore.api.query.query.bind(h.settingsStore.api.query)
    vi.spyOn(h.settingsStore.api.query, 'query').mockImplementation(async (input) => {
      if (input.collection === 'addon-device-settings') throw new Error('store unreachable')
      return await real(input)
    })
    const { parent, child } = await pair(h)

    await vi.waitFor(() => expect(warnsOf(h, parent)).toHaveLength(1))

    expect(JSON.stringify(warnsOf(h, parent)[0]?.[1])).toContain('settings-unknown')
    expect(await metaOf(h, child)).not.toBeNull()
    expect(owner.repointCalls.every((c) => c.dryRun)).toBe(true)
  })

  it('an applied fold names the settings it drops and the external identities it changes', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = {
      read: 'ok',
      error: null,
      references: [
        {
          kind: 'export',
          owner: 'core-blocks',
          refId: 'exp-1',
          label: 'Front door lock',
          outcome: 'repointed',
          detail: 'moved',
        },
      ],
    }
    const h = await setup({ hooks: [owner], reloadableProviders: [ADDON] })
    const real = h.settingsStore.api.query.query.bind(h.settingsStore.api.query)
    let childId = 0
    vi.spyOn(h.settingsStore.api.query, 'query').mockImplementation(async (input) => {
      if (input.collection === 'addon-device-settings') {
        return [{ id: 'a', data: { addonId: 'lock-guest-access', deviceId: String(childId) } }]
      }
      return await real(input)
    })
    const parent = await registerParent(h)
    const childDevice = new FakeDevice('node-1-ep1')
    childDevice.parentDeviceId = parent
    childDevice.type = 'lock'
    h.registry.register(ADDON, asDevice(childDevice))
    await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'node-1-ep1' })
    childId = childDevice.id
    await h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1-ep1',
      id: childDevice.id,
      type: 'lock',
      name: 'Lock',
      parentDeviceId: parent,
      config: {},
    })
    await h.provider.setLinkDeviceId({ deviceId: childDevice.id, linkDeviceId: parent })

    await vi.waitFor(() =>
      expect(h.logger.info).toHaveBeenCalledWith(
        'container fold applied',
        expect.objectContaining({
          tags: { deviceId: parent },
          meta: expect.objectContaining({
            settingsLost: ['lock-guest-access'],
            externalIdentityChange: [{ owner: 'core-blocks', label: 'Front door lock' }],
          }),
        }),
      ),
    )
  })

  it('a reload that failed stays reload-pending: a register does not retry it, the next boot pass does', async () => {
    const owner = fakeHook('core-blocks')
    owner.repoint = MOVED
    const reloadFails = { current: true }
    const h = await setup({ hooks: [owner], reloadableProviders: [ADDON], reloadFails })
    const { parent, child } = await pair(h)

    await vi.waitFor(async () => expect(await metaOf(h, child)).toBeNull())
    await vi.waitFor(() => expect(h.reloadCalls).toHaveLength(1))
    await vi.waitFor(() =>
      expect(h.logger.error).toHaveBeenCalledWith(
        'container fold: the parent could not be reloaded',
        expect.objectContaining({ tags: { deviceId: parent } }),
      ),
    )
    expect((await metaOf(h, parent))?.type).toBe('container')

    await registerNode(h, parent, true)
    await registerNode(h, parent, true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(h.reloadCalls).toHaveLength(1)

    reloadFails.current = false
    const next = await setup({
      hooks: [owner],
      reloadableProviders: [ADDON],
      persisted: {
        settings: h.settings,
        settingsStore: h.settingsStore,
        addonStoreUnreadable: h.addonStoreUnreadable,
      },
    })
    await vi.waitFor(() =>
      expect(next.reloadCalls).toEqual([{ addonId: ADDON, stableId: 'node-1' }]),
    )
  })
})
