/**
 * The forms a provider lists travel with every register (planning#1459) and the
 * core keeps them on the device, so a list can be answered while the provider is
 * away. A register that names none keeps what was known.
 */
import {
  type ContainerFoldDeclaration,
  DeviceType,
  type DeviceFormsDeclaration,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { asDevice, FakeDevice, type Harness, setup } from './device-manager-harness.js'

const ADDON = 'provider-esphome'
const FORMS = {
  forms: [
    { key: 'cover-1', type: DeviceType.Cover, label: 'Shutter' },
    { key: 'switch-1', type: DeviceType.Switch, label: 'Relay' },
  ],
  automatic: 'cover-1',
} as const

async function allocate(h: Harness): Promise<number> {
  const dev = new FakeDevice('board-1')
  dev.type = 'container'
  h.registry.register(ADDON, asDevice(dev))
  await h.provider.allocateDeviceId({ addonId: ADDON, stableId: 'board-1' })
  return dev.id
}

const register = (
  h: Harness,
  id: number,
  forms?: DeviceFormsDeclaration,
  fold?: ContainerFoldDeclaration,
) =>
  h.provider.registerDevice({
    addonId: ADDON,
    stableId: 'board-1',
    id,
    type: 'container',
    name: 'Board',
    parentDeviceId: null,
    config: {},
    ...(forms === undefined ? {} : { forms }),
    ...(fold === undefined ? {} : { fold }),
  })

describe('the forms of a device', () => {
  it('are stored from the register that lists them, and changed by the next one that lists others', async () => {
    const h = await setup()
    const id = await allocate(h)

    await register(h, id, FORMS)
    expect((await h.provider.loadMeta({ deviceId: id }))?.formOptions).toEqual(FORMS)

    const fewer: DeviceFormsDeclaration = { forms: [FORMS.forms[1]], automatic: 'container' }
    await register(h, id, fewer)
    expect((await h.provider.loadMeta({ deviceId: id }))?.formOptions).toEqual(fewer)
  })

  it('are kept by a register that names none', async () => {
    const h = await setup()
    const id = await allocate(h)
    await register(h, id, FORMS)

    await register(h, id)

    expect((await h.provider.loadMeta({ deviceId: id }))?.formOptions).toEqual(FORMS)
  })

  it('a device that never listed any has none, and no choice', async () => {
    const h = await setup()
    const id = await allocate(h)
    await register(h, id)

    const meta = await h.provider.loadMeta({ deviceId: id })
    expect(meta?.formOptions).toBeUndefined()
    expect(meta?.formChoice).toBeUndefined()
  })

  it('a device that lists forms and stops declaring a fold drops a declaration not applied yet', async () => {
    const h = await setup()
    const id = await allocate(h)
    const fold: ContainerFoldDeclaration = { type: DeviceType.Cover, primaryChildKey: 'cover-1' }
    await register(h, id)
    await register(h, id, FORMS, fold)
    expect((await h.provider.loadMeta({ deviceId: id }))?.fold).toEqual(fold)

    // The operator chose another form: the provider's declaration now carries no fold.
    await register(h, id, FORMS)

    expect((await h.provider.loadMeta({ deviceId: id }))?.fold).toBeUndefined()
  })

  it('a device that lists no forms and declares no fold keeps a declaration it made before', async () => {
    const h = await setup()
    const id = await allocate(h)
    const fold: ContainerFoldDeclaration = { type: DeviceType.Cover, primaryChildKey: 'cover-1' }
    await register(h, id)
    await register(h, id, undefined, fold)

    await register(h, id)

    expect((await h.provider.loadMeta({ deviceId: id }))?.fold).toEqual(fold)
  })
})
