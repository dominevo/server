import { describe, expect, it } from 'vitest'
import { collectHydratedFieldValues, type ConfigUISchema } from '../../interfaces/config-ui.js'
import { BaseAddon } from '../base-addon.js'
import { newWorld, worldContext, type KeychainWorld } from './keychain-world.js'

/**
 * The `person` scope (D1350): the addon declares the shape and holds no value. Its own store is
 * never read for it and never written by it.
 */

const CAP = 'player'

const cluster: ConfigUISchema = {
  sections: [
    {
      id: 'library',
      title: 'Library',
      app: 'media',
      fields: [
        { type: 'text', key: 'root', label: 'Root', default: '/media' },
        { type: 'number', key: 'jobs', label: 'Jobs', default: 2 },
      ],
    },
  ],
}

const person: ConfigUISchema = {
  sections: [
    {
      id: 'playback',
      title: 'Playback',
      app: 'media',
      fields: [{ type: 'boolean', key: 'autoplay', label: 'Autoplay', default: true }],
    },
  ],
}

class PlayerAddon extends BaseAddon<{ x: string }> {
  constructor() {
    super({ x: 'x' })
  }
  protected override scopedSettingsCapabilities(): readonly string[] {
    return [CAP]
  }
  protected override async clusterSettingsSchema(cap: string) {
    return cap === CAP ? cluster : null
  }
  protected override async personSettingsSchema(cap: string) {
    return cap === CAP ? person : null
  }
  protected async onInitialize() {
    return []
  }
}

async function boot(world: KeychainWorld = newWorld()): Promise<PlayerAddon> {
  const ctx = worldContext(world, 'player')
  const addon = new PlayerAddon()
  await addon.initialize({ ...ctx, kernel: { ...ctx.kernel, localNodeId: 'hub' } })
  return addon
}

describe('BaseAddon — the person scope', () => {
  it('lists the person schema after the home ones, and keeps the section app', async () => {
    const addon = await boot()
    expect(await addon.listScopedSettings()).toEqual([
      { cap: CAP, scope: 'cluster', sectionIds: ['library'] },
      { cap: CAP, scope: 'person', sectionIds: ['playback'] },
    ])
    const form = await addon.getScopedSettings('person', CAP)
    expect(form?.sections.map((section) => section.app)).toEqual(['media'])
  })

  it('serves the shape with its defaults and nothing of its own store', async () => {
    const world = newWorld()
    // A row of the addon's own store under the person key: it is not a person's value.
    world.store['autoplay'] = false
    const addon = await boot(world)
    const form = await addon.getScopedSettings('person', CAP)
    expect(Object.fromEntries(collectHydratedFieldValues(form))).toEqual({ autoplay: true })
  })

  it('refuses a value write and a value read of the person scope, and stores nothing', async () => {
    const world = newWorld()
    const addon = await boot(world)
    const before = world.blobWrites
    await expect(addon.updateScopedSettings('person', CAP, { autoplay: false })).rejects.toThrow(
      /person scope holds no value in the addon/,
    )
    await expect(addon.readScopedValues('person', CAP)).rejects.toThrow(
      /person scope holds no value in the addon/,
    )
    expect(world.blobWrites).toBe(before)
    expect(world.store['autoplay']).toBeUndefined()
  })

  it('does not count a person key among the keys of its own store', async () => {
    const addon = await boot()
    const { keys } = await addon.getDeclaredSettingsKeys()
    expect(keys).toContain('root')
    expect(keys).not.toContain('autoplay')
  })
})

describe('BaseAddon — a home write changes only the keys it names', () => {
  it('a key absent from the patch keeps its stored value', async () => {
    const addon = await boot()
    await addon.updateScopedSettings('cluster', CAP, { root: '/mnt/a', jobs: 7 })
    await addon.updateScopedSettings('cluster', CAP, { jobs: 3 })
    expect(await addon.readScopedValues('cluster', CAP)).toEqual({ root: '/mnt/a', jobs: 3 })
    // An empty patch changes nothing.
    await addon.updateScopedSettings('cluster', CAP, {})
    expect(await addon.readScopedValues('cluster', CAP)).toEqual({ root: '/mnt/a', jobs: 3 })
  })
})
