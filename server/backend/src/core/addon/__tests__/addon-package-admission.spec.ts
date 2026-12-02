import { describe, expect, it } from 'vitest'
import { judgePackageName } from '@dominevo/server/system'
import { admitPackage, declaresAddons } from '../addon-package-admission.js'

const ADDON_MANIFEST = { dominevo: { addons: [{ id: 'series-scraper' }] } }

describe('admitPackage', () => {
  it('admits an addon from any scope when it declares dominevo.addons[]', () => {
    expect(admitPackage('@apocaliss92/addon-series-scraper', ADDON_MANIFEST)).toEqual({ ok: true })
  })

  it('refuses a non-@dominevo package without a non-empty dominevo.addons[]', () => {
    for (const manifest of [{}, { dominevo: {} }, { dominevo: { addons: [] } }, null]) {
      expect(admitPackage('@other/addon-x', manifest)).toMatchObject({
        ok: false,
        reason: 'not-an-addon',
      })
    }
  })

  it('keeps admitting first-party packages by name', () => {
    expect(admitPackage('@dominevo/addon-pipeline', {})).toEqual({ ok: true })
  })

  it('refuses a name that could escape the addons directory', () => {
    for (const name of ['../evil', '@a/../b', '@a/b/c', 'A', '']) {
      expect(judgePackageName(name), name).not.toBe('ok')
      expect(admitPackage(name, ADDON_MANIFEST)).toMatchObject({
        ok: false,
        reason: 'invalid-name',
      })
    }
  })

  it('refuses an unscoped name with its own reason, even when it declares addons', () => {
    expect(admitPackage('addon-foo', ADDON_MANIFEST)).toMatchObject({
      ok: false,
      reason: 'unscoped-name',
    })
  })

  it('declaresAddons is false for a non-array', () => {
    expect(declaresAddons({ dominevo: { addons: {} } })).toBe(false)
  })
})
