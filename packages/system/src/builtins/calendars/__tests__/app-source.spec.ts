import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { aggregateApps } from '../../apps-aggregator/aggregate-apps.js'
import { createCalendarAppSource } from '../app-source.js'

describe('calendars app-source', () => {
  it('lists the Calendar app for the shell drawer', async () => {
    const apps = await createCalendarAppSource().listApps()
    expect(apps).toHaveLength(1)
    expect(apps[0]).toMatchObject({
      id: 'calendar',
      order: 19,
      entry: { kind: 'native', route: '/calendar' },
      reach: { kind: 'hub' },
      adminOnly: false,
      requiresFeature: 'calendars.view',
      acceptsTargets: ['day', 'event', 'weather'],
    })
  })

  it('is offered to an admin by the aggregator', async () => {
    const out = await aggregateApps(
      [{ id: 'calendars', ...createCalendarAppSource() }],
      { isAdmin: true },
      { warn: () => undefined },
    )
    expect(out.map((i) => i.app.id)).toEqual(['calendar'])
  })

  it('the addon declares and registers the app-source capability', () => {
    const pkg = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../../../package.json', import.meta.url)), 'utf8'),
    )
    const manifest = pkg.dominevo.addons.find((a: { id: string }) => a.id === 'calendars')
    expect(manifest.capabilities).toContainEqual({ name: 'app-source' })
    const source = readFileSync(
      fileURLToPath(new URL('../calendars.addon.ts', import.meta.url)),
      'utf8',
    )
    expect(source).toContain(
      '{ capability: appSourceCapability, provider: createCalendarAppSource() }',
    )
  })
})
