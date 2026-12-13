import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { AppDeclarationSchema } from '@dominevo/types'
import { buildAdminApp } from '../../server/admin-app'
import {
  ADMIN_NATIVE_APP_ID,
  PLUGIN_HOST_API,
  buildAdminNativeApp,
} from '../../server/admin-native-app'
import {
  PLUGIN_NATIVE_ASSET,
  PLUGIN_WEB_ASSET,
  readPluginVersion,
} from '../../server/plugin-version'

const dir = mkdtempSync(join(tmpdir(), 'admin-native-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('the native Admin app declaration', () => {
  it('is not declared while the bundle is not built: the web Admin stays the only surface', () => {
    expect(readPluginVersion(dir)).toBeNull()
    expect(buildAdminNativeApp(null)).toEqual([])
  })
  it('is declared as an admin-only rn-plugin at the host API the bundle exports', () => {
    const [app] = buildAdminNativeApp('1.0.0+abc')
    expect(AppDeclarationSchema.parse(app)).toBeDefined()
    expect(app).toMatchObject({
      id: ADMIN_NATIVE_APP_ID,
      adminOnly: true,
      entry: {
        kind: 'rn-plugin',
        native: PLUGIN_NATIVE_ASSET,
        web: PLUGIN_WEB_ASSET,
        hostApi: PLUGIN_HOST_API,
        version: '1.0.0+abc',
      },
    })
  })
  it('never takes the web Admin id: a viewer below the host API still opens the web Admin', () => {
    const web = buildAdminApp()
    expect(web.entry.kind).toBe('web')
    expect(ADMIN_NATIVE_APP_ID).not.toBe(web.id)
  })
  it('the version changes when a bundle changes under the same package version', () => {
    mkdirSync(join(dir, 'dist', 'rn-app'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '2.0.0' }))
    writeFileSync(join(dir, PLUGIN_NATIVE_ASSET), 'a')
    writeFileSync(join(dir, PLUGIN_WEB_ASSET), 'a')
    const first = readPluginVersion(dir)
    writeFileSync(join(dir, PLUGIN_WEB_ASSET), 'b')
    const second = readPluginVersion(dir)
    expect(first).toMatch(/^2\.0\.0\+[0-9a-f]{12}$/)
    expect(second).not.toBe(first)
  })
})
