/**
 * Taking another form (planning#1459): the operator's pick is judged by the same dry
 * run the automatic fold uses, applied by the same pass, and stored only when it holds.
 */
import {
  type ContainerFoldDeclaration,
  type DeviceFormsDeclaration,
  DeviceType,
  type DeviceRepointResult,
} from '@dominevo/types'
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
const FORMS: DeviceFormsDeclaration = {
  forms: [{ key: 'ep1', type: DeviceType.Lock, label: 'Lock' }],
  automatic: 'container',
}
const MOVED: DeviceRepointResult = { read: 'ok', error: null, references: [] }
const REPOINTED: DeviceRepointResult = {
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

const registerNode = (
  h: Harness,
  id: number,
  forms?: DeviceFormsDeclaration,
  fold?: ContainerFoldDeclaration,
) =>
  h.provider.registerDevice({
    addonId: ADDON,
    stableId: 'node-1',
    id,
    type: 'container',
    name: 'Door node',
    parentDeviceId: null,
    config: {},
    ...(forms === undefined ? {} : { forms }),
    ...(fold === undefined ? {} : { fold }),
  })

/** A promise a spec settles by hand: the controlled interleaving, no sleeps. */
function deferred() {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const LOCK_RULE: ContainerFoldDeclaration = { type: DeviceType.Lock, primaryChildKey: 'ep1' }

async function fixture(opts: {
  repoint: DeviceRepointResult
  withForms?: boolean
  withChild?: boolean
}) {
  const hook: FakeHook = fakeHook('core-blocks')
  hook.repoint = opts.repoint
  const h = await setup({ hooks: [hook], reloadableProviders: [ADDON] })
  const dev = new FakeDevice('node-1')
  dev.type = 'container'
  h.registry.register(ADDON, asDevice(dev))
  await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'node-1' })
  await registerNode(h, dev.id, opts.withForms === false ? undefined : FORMS)
  let child = 0
  if (opts.withChild !== false) {
    const childDevice = new FakeDevice('node-1-ep1')
    childDevice.parentDeviceId = dev.id
    childDevice.type = 'lock'
    h.registry.register(ADDON, asDevice(childDevice))
    await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'node-1-ep1' })
    await h.provider.registerDevice({
      addonId: ADDON,
      stableId: 'node-1-ep1',
      id: childDevice.id,
      type: 'lock',
      name: 'Lock',
      parentDeviceId: dev.id,
      config: {},
    })
    await h.provider.setLinkDeviceId({ deviceId: childDevice.id, linkDeviceId: dev.id })
    child = childDevice.id
  }
  return { h, hook, parent: dev.id, child }
}

/** Look at the preview, then ask for exactly that, as the page does. */
const confirmed = async (h: Harness, deviceId: number, key: string) => {
  const { stamp } = await h.provider.setDeviceForm({ deviceId, key, dryRun: true })
  return await h.provider.setDeviceForm({ deviceId, key, dryRun: false, stamp })
}

const metaOf = (h: Harness, deviceId: number) => h.provider.loadMeta({ deviceId })

describe('getDeviceForms', () => {
  it('lists the forms, the container form last, with the automatic one and no pick', async () => {
    const { h, parent } = await fixture({ repoint: MOVED })
    const forms = await h.provider.getDeviceForms({ deviceId: parent })
    expect(forms).toMatchObject({
      automatic: 'container',
      current: 'container',
      choice: null,
      changeable: true,
      reasons: [],
    })
    expect(forms?.forms.map((f) => f.key)).toEqual(['ep1', 'container'])
  })

  it('is null for a device whose provider lists no forms', async () => {
    const { h, parent } = await fixture({ repoint: MOVED, withForms: false })
    expect(await h.provider.getDeviceForms({ deviceId: parent })).toBeNull()
  })
})

describe('setDeviceForm', () => {
  it('folds the child through the one apply path and keeps the pick', async () => {
    const { h, hook, parent, child } = await fixture({ repoint: MOVED })

    const result = await confirmed(h, parent, 'ep1')

    expect(result).toMatchObject({ status: 'applied', choice: 'ep1', refusals: [] })
    const meta = await metaOf(h, parent)
    expect(meta?.formChoice).toBe('ep1')
    expect(meta?.fold?.appliedAt).toEqual(expect.any(Number))
    expect(meta?.fold?.type).toBe(DeviceType.Lock)
    expect(await metaOf(h, child)).toBeNull()
    expect(hook.repointCalls.map((c) => c.dryRun)).toEqual([true, true, true, false])
    const forms = await h.provider.getDeviceForms({ deviceId: parent })
    expect(forms).toMatchObject({ current: 'ep1', choice: 'ep1', changeable: true })
  })

  it('records what the apply moved off the child, and a later register keeps it', async () => {
    const { h, parent, child } = await fixture({ repoint: REPOINTED })

    await confirmed(h, parent, 'ep1')
    await registerNode(h, parent, FORMS)

    expect((await metaOf(h, parent))?.fold?.repointed).toEqual({
      childDeviceId: child,
      childStableId: 'node-1-ep1',
      references: [
        {
          owner: 'core-blocks',
          refId: 'block-1',
          kind: 'automation',
          label: 'Porch light',
          outcome: 'repointed',
        },
      ],
      settingsLost: [],
      child: { name: 'Lock', location: null, areaId: null },
      ownRole: null,
    })
  })

  it('a refused fold stores no pick, changes nothing, and hands the refusals to the caller', async () => {
    const { h, hook, parent, child } = await fixture({ repoint: HAND_EDITED })

    const result = await confirmed(h, parent, 'ep1')

    expect(result.status).toBe('refused')
    expect(result.refusals).toMatchObject([
      {
        code: 'thing-not-taken',
        thing: { refId: 'block-9' },
        cause: { code: 'owner-refused', owner: 'core-blocks', detail: 'hand-edited code' },
      },
    ])
    const meta = await metaOf(h, parent)
    expect(meta?.formChoice).toBeUndefined()
    expect(meta?.fold).toBeUndefined()
    expect(await metaOf(h, child)).not.toBeNull()
    expect(hook.repointCalls.every((c) => c.dryRun)).toBe(true)
  })

  it('dryRun judges the form and changes nothing', async () => {
    const { h, hook, parent, child } = await fixture({ repoint: MOVED })

    const result = await h.provider.setDeviceForm({ deviceId: parent, key: 'ep1', dryRun: true })

    expect(result).toMatchObject({ status: 'dry-run', choice: 'ep1', refusals: [] })
    const meta = await metaOf(h, parent)
    expect(meta?.formChoice).toBeUndefined()
    expect(meta?.fold).toBeUndefined()
    expect(await metaOf(h, child)).not.toBeNull()
    expect(hook.repointCalls.every((c) => c.dryRun)).toBe(true)
  })

  it('refuses a key that is not a form of the device', async () => {
    const { h, parent } = await fixture({ repoint: MOVED })
    const result = await h.provider.setDeviceForm({ deviceId: parent, key: 'nope', dryRun: false })
    expect(result.status).toBe('refused')
    expect(result.refusals).toEqual([{ code: 'form-unknown' }])
    expect((await metaOf(h, parent))?.formChoice).toBeUndefined()
  })

  it('refuses a device whose provider lists no forms', async () => {
    const { h, parent } = await fixture({ repoint: MOVED, withForms: false })
    const result = await confirmed(h, parent, 'ep1')
    expect(result.status).toBe('refused')
    expect((await metaOf(h, parent))?.formChoice).toBeUndefined()
  })

  it('refuses a fold whose child does not exist, and stores nothing', async () => {
    const { h, parent } = await fixture({ repoint: MOVED, withChild: false })
    const result = await confirmed(h, parent, 'ep1')
    expect(result.status).toBe('refused')
    expect(result.refusals).toEqual([{ code: 'part-missing', part: 'Lock' }])
    expect((await metaOf(h, parent))?.formChoice).toBeUndefined()
    expect((await metaOf(h, parent))?.fold).toBeUndefined()
  })

  it.each([
    { stamp: null },
    {},
  ])('refuses to fold the child without the preview the operator confirmed (%o)', async (given) => {
    const { h, hook, parent, child } = await fixture({ repoint: MOVED })
    const ask = { deviceId: parent, key: 'ep1', dryRun: false, ...given }

    const result = await h.provider.setDeviceForm(ask)

    expect(result.status).toBe('refused')
    expect(result.stamp).toEqual(expect.any(String))
    expect((await metaOf(h, parent))?.formChoice).toBeUndefined()
    expect(await metaOf(h, child)).not.toBeNull()
    expect(hook.repointCalls.every((c) => c.dryRun)).toBe(true)
  })

  it('refuses to move a folded device without the preview the operator confirmed', async () => {
    const { h, parent } = await fixture({ repoint: MOVED })
    await confirmed(h, parent, 'ep1')

    const result = await h.provider.setDeviceForm({
      deviceId: parent,
      key: 'container',
      dryRun: false,
    })

    expect(result.status).toBe('refused')
    expect((await metaOf(h, parent))?.formChoice).toBe('ep1')
  })

  it('the container form is stored as the pick and no register changes it', async () => {
    const { h, parent } = await fixture({ repoint: MOVED })

    const result = await h.provider.setDeviceForm({
      deviceId: parent,
      key: 'container',
      dryRun: false,
    })
    await registerNode(h, parent, FORMS)
    await registerNode(h, parent)

    expect(result).toMatchObject({ status: 'applied', choice: 'container' })
    expect((await metaOf(h, parent))?.formChoice).toBe('container')
  })

  describe('a blocked form', () => {
    it('dryRun with refusals answers refused, naming them, and stores nothing', async () => {
      const { h, parent } = await fixture({ repoint: HAND_EDITED })

      const result = await h.provider.setDeviceForm({ deviceId: parent, key: 'ep1', dryRun: true })

      expect(result.status).toBe('refused')
      expect(result.refusals.length).toBeGreaterThan(0)
      expect(result.report?.refusals).toEqual(result.refusals)
      const meta = await metaOf(h, parent)
      expect(meta?.fold).toBeUndefined()
      expect(meta?.formChoice).toBeUndefined()
    })

    it('judges the form before storing anything: no fold is on the device while its dry run is open', async () => {
      const { h, hook, parent } = await fixture({ repoint: HAND_EDITED })
      const seen: unknown[] = []
      hook.onRepoint = async () => {
        const meta = await metaOf(h, parent)
        seen.push(meta?.fold, meta?.formChoice)
      }

      const result = await confirmed(h, parent, 'ep1')

      expect(result.status).toBe('refused')
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.every((value) => value === undefined)).toBe(true)
    })
  })

  describe('a stale declaration', () => {
    it('a fold a legacy register stored against the container choice is dropped, never applied', async () => {
      const { h, hook, parent, child } = await fixture({ repoint: MOVED })
      await h.provider.setDeviceForm({ deviceId: parent, key: 'container', dryRun: false })
      // A register that lists no forms states its rule as final: it lands on the row.
      await registerNode(h, parent, undefined, LOCK_RULE)

      await vi.waitFor(async () => expect((await metaOf(h, parent))?.fold).toBeUndefined())
      expect(await metaOf(h, child)).not.toBeNull()
      expect(hook.repointCalls.filter((c) => !c.dryRun)).toEqual([])
    })
  })

  describe('races', () => {
    it('a fold the autopilot is applying is not completed once the operator chose the container form', async () => {
      const { h, hook, parent, child } = await fixture({ repoint: MOVED })
      const entered = deferred()
      const release = deferred()
      hook.onRepoint = async () => {
        hook.onRepoint = undefined
        entered.resolve()
        await release.promise
      }
      // The provider's own rule declares the lock: the autopilot starts judging it ...
      await registerNode(h, parent, FORMS, LOCK_RULE)
      await entered.promise
      // ... and while its dry run is open the operator keeps the container.
      const chosen = await h.provider.setDeviceForm({
        deviceId: parent,
        key: 'container',
        dryRun: false,
      })
      expect(chosen.status).toBe('applied')
      release.resolve()

      // The pass says it dropped the stale declaration: its end, with nothing applied.
      await vi.waitFor(() =>
        expect(
          (h.logger.warn as Mock).mock.calls.filter(
            (call) =>
              String(call[0]).includes("operator's choice of form") &&
              (call[1] as { tags?: { deviceId?: number } } | undefined)?.tags?.deviceId === parent,
          ),
        ).toHaveLength(1),
      )
      expect((await metaOf(h, parent))?.fold).toBeUndefined()
      expect(await metaOf(h, child)).not.toBeNull()
      expect(hook.repointCalls.filter((c) => !c.dryRun)).toEqual([])
      expect((await metaOf(h, parent))?.formChoice).toBe('container')
    })

    it('an apply that is overtaken by the container choice keeps the child, and the failed pick does not restore what it replaced', async () => {
      const { h, hook, parent, child } = await fixture({ repoint: MOVED })
      const entered = deferred()
      const release = deferred()
      // Only the WRITE re-point is held open: the pick is stored, the dry runs have passed.
      hook.onRepoint = async (call) => {
        if (call.dryRun) return
        hook.onRepoint = undefined
        entered.resolve()
        await release.promise
      }
      const pick = confirmed(h, parent, 'ep1')
      await entered.promise
      await h.provider.setDeviceForm({ deviceId: parent, key: 'container', dryRun: false })
      release.resolve()

      const result = await pick

      expect(result.status).toBe('refused')
      const meta = await metaOf(h, parent)
      expect(meta?.formChoice).toBe('container')
      expect(meta?.fold).toBeUndefined()
      expect(await metaOf(h, child)).not.toBeNull()
    })

    it('a pick judged before an autopilot apply landed does not overwrite the applied fold', async () => {
      const { h, hook, parent, child } = await fixture({ repoint: MOVED })
      const entered = deferred()
      const release = deferred()
      const ask = { deviceId: parent, key: 'ep1' }
      const { stamp } = await h.provider.setDeviceForm({ ...ask, dryRun: true })
      // The judging of the apply is held open ...
      hook.onRepoint = async () => {
        hook.onRepoint = undefined
        entered.resolve()
        await release.promise
      }
      const pick = h.provider.setDeviceForm({ ...ask, dryRun: false, stamp })
      await entered.promise
      // ... while the provider's rule is applied by the autopilot.
      await registerNode(h, parent, FORMS, LOCK_RULE)
      await vi.waitFor(async () => expect((await metaOf(h, parent))?.fold?.appliedAt).toBeDefined())
      await vi.waitFor(async () => expect(await metaOf(h, child)).toBeNull())
      const appliedAt = (await metaOf(h, parent))?.fold?.appliedAt
      release.resolve()

      const result = await pick

      expect(result.status).toBe('refused')
      // Refused at the write, on the row as it is under the lock: not by a later apply that found no child.
      expect(result.report).toBeNull()
      expect(result.refusals).toContainEqual({ code: 'state-changed' })
      const meta = await metaOf(h, parent)
      expect(meta?.fold?.appliedAt).toBe(appliedAt)
      expect(meta?.formChoice).toBeUndefined()
    })
  })
})
