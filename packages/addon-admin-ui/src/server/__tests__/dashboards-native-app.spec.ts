import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppEntrySchema } from '@dominevo/types'
import { readAppEntry } from '@dominevo/types/node'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import en from '../../../i18n/en.json'
import itCatalog from '../../../i18n/it.json'
import { buildApps } from '../apps'
import { DASHBOARDS_NATIVE_HOST_API } from '../dashboards-app'
import { readDashboardsNativeEntry } from '../dashboards-native-entry'

let packageDir: string
beforeEach(() => {
  packageDir = mkdtempSync(join(tmpdir(), 'admin-ui-app-'))
  writeFileSync(join(packageDir, 'package.json'), '{"name":"x","version":"1.2.3"}')
})
afterEach(() => rmSync(packageDir, { recursive: true, force: true }))

const buildBundle = (): void => {
  const dir = join(packageDir, 'dist', 'rn-app')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'index.native.js'), 'native')
  writeFileSync(join(dir, 'index.web.js'), 'web')
}

const ids = (packageDirectory: string): readonly string[] =>
  buildApps([], readDashboardsNativeEntry(packageDirectory)).map((app) => app.id)

describe('the native dashboards app', () => {
  it('is not offered while the bundle is not built', () => {
    expect(readDashboardsNativeEntry(packageDir)).toBeNull()
    expect(ids(packageDir)).toEqual(['admin', 'dashboards'])
  })

  it('is offered to administrators only, right after the dashboards, once built', () => {
    buildBundle()
    const apps = buildApps([], readDashboardsNativeEntry(packageDir))
    const native = apps.find((app) => app.id === 'dashboards-native')
    const web = apps.find((app) => app.id === 'dashboards')
    expect(native).toMatchObject({
      adminOnly: true,
      order: 13,
      icon: web?.icon,
      reach: { kind: 'hub' },
      label: { key: 'admin-ui:apps.dashboardsNative' },
    })
    expect(AppEntrySchema.safeParse(native?.entry).success).toBe(true)
    expect(native?.entry).toEqual(readAppEntry(packageDir, 'dist/rn-app', 37))
  })

  it('leaves the web dashboards as they were, for everybody', () => {
    buildBundle()
    const web = buildApps([], readDashboardsNativeEntry(packageDir)).find(
      (app) => app.id === 'dashboards',
    )
    expect(web).toEqual(buildApps([], null).find((app) => app.id === 'dashboards'))
    expect(web).toMatchObject({ adminOnly: false, entry: { kind: 'web', path: '/dashboard' } })
  })

  it('asks a viewer of host API 37', () => {
    expect(DASHBOARDS_NATIVE_HOST_API).toBe(37)
  })

  it('has its label in both languages of the package', () => {
    expect(en).toHaveProperty(['apps.dashboardsNative'])
    expect(itCatalog).toHaveProperty(['apps.dashboardsNative'])
  })
})
