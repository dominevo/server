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
import { describe, expect, it, type Mock } from 'vitest'
import { asDevice, FakeDevice, type Harness, setup } from './device-manager-harness.js'

const ADDON = 'provider-esphome'
const FORMS = {
  forms: [
    { key: 'cover-1', type: DeviceType.Cover, label: 'Shutter' },
    { key: 'switch-1', type: DeviceType.Switch, label: 'Relay' },
  ],
  automatic: 'cover-1',
} as const

async function allocate(h: Harness, formChoice?: string): Promise<number> {
  const dev = new FakeDevice('board-1')
  dev.type = 'container'
  h.registry.register(ADDON, asDevice(dev))
  const { id } = await h.provider.allocateDeviceId({
    addonId: ADDON,
    stableId: 'board-1',
    ...(formChoice === undefined ? {} : { formChoice }),
  })
  return id
}

const COVER_RULE: ContainerFoldDeclaration = { type: DeviceType.Cover, primaryChildKey: 'cover-1' }

const droppedFoldLogs = (h: Harness, id: number): unknown[][] =>
  (h.logger.warn as Mock).mock.calls.filter(
    (call) =>
      String(call[0]).includes('declared fold') &&
      (call[1] as { tags?: { deviceId?: number } } | undefined)?.tags?.deviceId === id,
  )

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

  describe('the core resolves the declared fold against its OWN choice, under the device lock', () => {
    it('a register built before the operator chose the container form does not store the automatic fold', async () => {
      const h = await setup()
      const id = await allocate(h)
      await register(h, id, FORMS)
      // The provider read "no choice" and built this payload; then the operator chose.
      const stale = { forms: FORMS, fold: COVER_RULE }
      expect(
        await h.provider.setDeviceForm({ deviceId: id, key: 'container', dryRun: false }),
      ).toMatchObject({ status: 'applied' })

      await register(h, id, stale.forms, stale.fold)

      const meta = await h.provider.loadMeta({ deviceId: id })
      expect(meta?.fold).toBeUndefined()
      expect(meta?.formChoice).toBe('container')
      expect(droppedFoldLogs(h, id)).toHaveLength(1)
    })

    it('a stale automatic fold is replaced by the fold of the form the operator chose', async () => {
      const h = await setup()
      const id = await allocate(h, 'switch-1')
      await register(h, id)

      await register(h, id, FORMS, COVER_RULE)

      expect((await h.provider.loadMeta({ deviceId: id }))?.fold).toEqual({
        type: DeviceType.Switch,
        primaryChildKey: 'switch-1',
      })
    })

    it('no choice keeps the provider rule, and says nothing', async () => {
      const h = await setup()
      const id = await allocate(h)
      await register(h, id)

      await register(h, id, FORMS, COVER_RULE)

      expect((await h.provider.loadMeta({ deviceId: id }))?.fold).toEqual(COVER_RULE)
      expect(droppedFoldLogs(h, id)).toEqual([])
    })

    it('a choice the provider no longer lists folds nothing and is never another key', async () => {
      const h = await setup()
      const id = await allocate(h, 'gone')
      await register(h, id)

      await register(h, id, FORMS, COVER_RULE)

      expect((await h.provider.loadMeta({ deviceId: id }))?.fold).toBeUndefined()
      expect(droppedFoldLogs(h, id)).toHaveLength(1)
    })

    it('no choice and a provider rule that is now none withdraws the unapplied declaration', async () => {
      const h = await setup()
      const id = await allocate(h)
      await register(h, id)
      await register(h, id, FORMS, COVER_RULE)

      await register(h, id, FORMS)

      // No choice: the provider's rule is now "none", so the unapplied declaration goes.
      expect((await h.provider.loadMeta({ deviceId: id }))?.fold).toBeUndefined()
    })
  })
})
