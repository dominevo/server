import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AppDeclarationSchema } from '@dominevo/types'
import { buildCoreApps } from '../app-source.js'
import { CORE_APPS, type CoreAppSpec } from '../core-apps.js'

const CALENDAR = CORE_APPS.find((app) => app.id === 'calendar')
const INTERCOM = CORE_APPS.find((app) => app.id === 'intercom')

function ready(spec: CoreAppSpec): CoreAppSpec {
  return { ...spec, ready: true }
}

describe('the core apps declarations', () => {
  it('lists the two core apps under their existing ids', () => {
    expect(CORE_APPS.map((app) => app.id)).toEqual(['intercom', 'calendar'])
  })

  it('declares both apps once every bundle is built, Intercom first', () => {
    expect(buildCoreApps(CORE_APPS, () => '1.0.0+abc').map((app) => app.id)).toEqual(['intercom', 'calendar'])
  })

  it('declares nothing for an app that is not ready, even with its bundle built', () => {
    expect(buildCoreApps(CORE_APPS.map((spec) => ({ ...spec, ready: false })), () => '1.0.0+abc')).toEqual([])
  })

  it('declares nothing for a ready app whose bundle is not built', () => {
    expect(buildCoreApps(CORE_APPS.map(ready), () => null)).toEqual([])
  })

  it('declares only the app that is ready and built', () => {
    if (CALENDAR === undefined) throw new Error('calendar spec missing')
    const apps = buildCoreApps(
      [ready(CALENDAR), ...CORE_APPS.filter((a) => a !== CALENDAR).map((spec) => ({ ...spec, ready: false }))],
      (spec) => (spec.id === 'calendar' ? '1.0.0+abc' : null),
    )
    expect(apps.map((app) => app.id)).toEqual(['calendar'])
  })

  it('keeps the order, the targets and the required feature the builtin declarations had', () => {
    const apps = buildCoreApps(CORE_APPS.map(ready), (spec) => `1.0.0+${spec.id}`)
    const calendar = apps.find((app) => app.id === 'calendar')
    const intercom = apps.find((app) => app.id === 'intercom')
    expect(intercom).toMatchObject({ order: 18, adminOnly: false, nav: [] })
    expect(intercom?.requiresFeature).toBeUndefined()
    expect(intercom?.acceptsTargets).toBeUndefined()
    expect(calendar).toMatchObject({
      order: 19,
      adminOnly: false,
      acceptsTargets: ['day', 'event'],
      requiresFeature: 'calendars.view',
    })
  })

  it('declares each app as an rn-plugin of its own bundle directory, valid for the schema', () => {
    const apps = buildCoreApps(CORE_APPS.map(ready), (spec) => `1.0.0+${spec.id}`)
    for (const app of apps) {
      expect(() => AppDeclarationSchema.parse(app)).not.toThrow()
      expect(app.entry).toEqual({
        kind: 'rn-plugin',
        native: `dist/rn-app/${app.id}/index.native.js`,
        web: `dist/rn-app/${app.id}/index.web.js`,
        hostApi: expect.any(Number),
        version: `1.0.0+${app.id}`,
      })
      expect(app.icon).toEqual({ kind: 'image', asset: `assets/${app.id}-icon.svg` })
    }
  })

  it('declares the host API its entry file exports', () => {
    for (const spec of CORE_APPS) {
      const entry = readFileSync(
        fileURLToPath(new URL(`../apps/${spec.id}/index.tsx`, import.meta.url)),
        'utf8',
      )
      expect(entry).toContain(`export const hostApi = ${spec.hostApi}`)
    }
  })

  it('has both apps switched on, each with the host API of its screens', () => {
    expect(INTERCOM?.ready).toBe(true)
    expect(CALENDAR?.ready).toBe(true)
    expect(INTERCOM?.hostApi).toBe(25)
    expect(CALENDAR?.hostApi).toBe(25)
  })
})
