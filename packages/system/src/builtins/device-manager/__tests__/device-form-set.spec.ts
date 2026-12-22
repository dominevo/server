/**
 * Taking another form (planning#1459): the operator's pick is judged by the same dry
 * run the automatic fold uses, applied by the same pass, and stored only when it holds.
 */
import { type DeviceFormsDeclaration, DeviceType, type DeviceRepointResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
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

const registerNode = (h: Harness, id: number, forms?: DeviceFormsDeclaration) =>
  h.provider.registerDevice({
    addonId: ADDON,
    stableId: 'node-1',
    id,
    type: 'container',
    name: 'Door node',
    parentDeviceId: null,
    config: {},
    ...(forms === undefined ? {} : { forms }),
  })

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
      reason: null,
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

    const result = await h.provider.setDeviceForm({ deviceId: parent, key: 'ep1', dryRun: false })

    expect(result).toMatchObject({ status: 'applied', choice: 'ep1', refusals: [] })
    const meta = await metaOf(h, parent)
    expect(meta?.formChoice).toBe('ep1')
    expect(meta?.fold?.appliedAt).toEqual(expect.any(Number))
    expect(meta?.fold?.type).toBe(DeviceType.Lock)
    expect(await metaOf(h, child)).toBeNull()
    expect(hook.repointCalls.map((c) => c.dryRun)).toEqual([true, true, false])
    const forms = await h.provider.getDeviceForms({ deviceId: parent })
    expect(forms).toMatchObject({ current: 'ep1', choice: 'ep1', changeable: false })
  })

  it('records what the apply moved off the child, and a later register keeps it', async () => {
    const { h, parent, child } = await fixture({ repoint: REPOINTED })

    await h.provider.setDeviceForm({ deviceId: parent, key: 'ep1', dryRun: false })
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
    })
  })

  it('a refused fold stores no pick, changes nothing, and hands the refusals to the caller', async () => {
    const { h, hook, parent, child } = await fixture({ repoint: HAND_EDITED })

    const result = await h.provider.setDeviceForm({ deviceId: parent, key: 'ep1', dryRun: false })

    expect(result.status).toBe('refused')
    expect(result.refusals).toEqual([expect.stringContaining('block-9')])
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

  it('refuses a key that is not a form of the device, by name', async () => {
    const { h, parent } = await fixture({ repoint: MOVED })
    const result = await h.provider.setDeviceForm({ deviceId: parent, key: 'nope', dryRun: false })
    expect(result.status).toBe('refused')
    expect(result.refusals[0]).toContain('"nope"')
    expect((await metaOf(h, parent))?.formChoice).toBeUndefined()
  })

  it('refuses a device whose provider lists no forms', async () => {
    const { h, parent } = await fixture({ repoint: MOVED, withForms: false })
    const result = await h.provider.setDeviceForm({ deviceId: parent, key: 'ep1', dryRun: false })
    expect(result.status).toBe('refused')
    expect((await metaOf(h, parent))?.formChoice).toBeUndefined()
  })

  it('refuses a fold whose child does not exist, and stores nothing', async () => {
    const { h, parent } = await fixture({ repoint: MOVED, withChild: false })
    const result = await h.provider.setDeviceForm({ deviceId: parent, key: 'ep1', dryRun: false })
    expect(result.status).toBe('refused')
    expect(result.refusals[0]).toContain('ep1')
    expect((await metaOf(h, parent))?.formChoice).toBeUndefined()
    expect((await metaOf(h, parent))?.fold).toBeUndefined()
  })

  it('refuses a device that is already folded', async () => {
    const { h, parent } = await fixture({ repoint: MOVED })
    await h.provider.setDeviceForm({ deviceId: parent, key: 'ep1', dryRun: false })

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
})
