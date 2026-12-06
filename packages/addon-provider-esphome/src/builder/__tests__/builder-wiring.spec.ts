import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildEsphomeBuilderApp } from '../../builder-app-source.js'
import { BUILDER_MOUNT_PREFIX } from '../builder-args.js'
import { DEFAULT_BUILDER_VERSION } from '../builder-env.js'
import { espBuilderSettingsSchema } from '../builder-settings.js'

describe('ESPHome Builder app', () => {
  const app = buildEsphomeBuilderApp()

  it('is a web app at the data-plane mount, for admins only', () => {
    expect(app.adminOnly).toBe(true)
    expect(app.entry).toEqual({
      kind: 'web',
      path: `${BUILDER_MOUNT_PREFIX}/`,
      auth: 'session-cookie',
    })
    expect(app.reach).toEqual({ kind: 'hub' })
    expect(app.label.fallback).toBe('ESPHome Builder')
  })

  it('is declared by the manifest, by name, with no behavioural metadata', () => {
    const pkg: { dominevo: { addons: Array<{ capabilities: Array<Record<string, unknown>> }> } } =
      JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8'))
    const entry = pkg.dominevo.addons[0]?.capabilities.find((c) => c['name'] === 'app-source')
    expect(entry).toEqual({ name: 'app-source' })
  })
})

describe('builder settings', () => {
  it('pins the default version and a ten minute idle stop', () => {
    const s = espBuilderSettingsSchema.parse({})
    expect(s.builderVersion).toBe(DEFAULT_BUILDER_VERSION)
    expect(s.builderIdleMinutes).toBe(10)
    expect(s.builderSecrets).toBe('')
  })

  it('keeps an operator-chosen version, and falls back from one that is not a version', () => {
    expect(espBuilderSettingsSchema.parse({ builderVersion: ' 1.30.0 ' }).builderVersion).toBe(
      '1.30.0',
    )
    expect(espBuilderSettingsSchema.parse({ builderVersion: 'latest' }).builderVersion).toBe(
      DEFAULT_BUILDER_VERSION,
    )
  })
})
