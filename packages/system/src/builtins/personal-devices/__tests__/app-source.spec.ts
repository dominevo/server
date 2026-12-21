import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { aggregateApps } from '../../apps-aggregator/aggregate-apps.js'
import { createIntercomAppSource } from '../app-source.js'

describe('personal-devices app-source', () => {
  it('lists the Intercom app for the shell drawer', async () => {
    const apps = await createIntercomAppSource().listApps()
    expect(apps).toHaveLength(1)
    expect(apps[0]).toMatchObject({
      id: 'intercom',
      order: 18,
      entry: { kind: 'native', route: '/intercom' },
      adminOnly: false,
    })
    expect(apps[0]?.requiresFeature).toBeUndefined()
    expect(apps[0]?.acceptsTargets).toBeUndefined()
  })

  it('is offered to a non-admin user by the aggregator', async () => {
    const out = await aggregateApps(
      [{ id: 'provider-personal-devices', ...createIntercomAppSource() }],
      { isAdmin: false },
      { warn: () => undefined },
    )
    expect(out.map((i) => i.app.id)).toEqual(['intercom'])
  })

  it('the addon declares and registers the app-source capability', () => {
    const pkg = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../../../package.json', import.meta.url)), 'utf8'),
    )
    const manifest = pkg.dominevo.addons.find(
      (a: { id: string }) => a.id === 'provider-personal-devices',
    )
    expect(manifest.capabilities).toContainEqual({ name: 'app-source' })
    const source = readFileSync(
      fileURLToPath(new URL('../personal-devices.addon.ts', import.meta.url)),
      'utf8',
    )
    expect(source).toContain(
      '{ capability: appSourceCapability, provider: createIntercomAppSource() }',
    )
  })
})
