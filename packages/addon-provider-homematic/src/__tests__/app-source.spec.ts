import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppDeclarationSchema } from '@dominevo/types'
import { buildHomematicApps, HOMEMATIC_APP_ID } from '../app-source.js'
import {
  PLUGIN_NATIVE_ASSET,
  PLUGIN_WEB_ASSET,
  readPluginVersion,
} from '../rn-app/plugin-version.js'

describe('homematic app-source', () => {
  it('is an admin-only rn-plugin app of the hub, as a valid declaration, with the Homematic logo', () => {
    const [app] = buildHomematicApps('1.2.3+abc')
    expect(AppDeclarationSchema.parse(app)).toMatchObject({
      id: HOMEMATIC_APP_ID,
      adminOnly: true,
      reach: { kind: 'hub' },
      entry: { kind: 'rn-plugin', hostApi: 13, version: '1.2.3+abc' },
    })
    expect(app?.icon.kind).toBe('image')
    if (app?.icon.kind !== 'image') return
    expect(existsSync(resolve(__dirname, '../../', app.icon.asset))).toBe(true)
  })

  it('declares nothing while the plugin is not built, so a dev checkout keeps only the admin page', () => {
    expect(buildHomematicApps(null)).toEqual([])
  })

  it('keys the cache on the built bundles: a rebuild of the same version changes it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccu-app-'))
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.2.3' }))
    expect(readPluginVersion(dir)).toBeNull()
    mkdirSync(join(dir, 'dist/rn-app'), { recursive: true })
    writeFileSync(join(dir, PLUGIN_NATIVE_ASSET), 'a')
    writeFileSync(join(dir, PLUGIN_WEB_ASSET), 'b')
    const first = readPluginVersion(dir)
    writeFileSync(join(dir, PLUGIN_WEB_ASSET), 'c')
    expect(first).toMatch(/^1\.2\.3\+[0-9a-f]{12}$/)
    expect(readPluginVersion(dir)).not.toBe(first)
  })
})
