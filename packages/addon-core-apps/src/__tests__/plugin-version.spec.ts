import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readBundleVersion } from '../plugin-version.js'

describe('readBundleVersion', () => {
  let dir = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'core-apps-'))
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '2.0.0' }))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function bundle(app: string, native: string, web: string): void {
    const out = join(dir, 'dist', 'rn-app', app)
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'index.native.js'), native)
    writeFileSync(join(out, 'index.web.js'), web)
  }

  it('is null while the app bundles are not built', () => {
    expect(readBundleVersion(dir, 'calendar')).toBeNull()
  })

  it('hashes the app own bundles: another app rebuilt does not move it', () => {
    bundle('calendar', 'a', 'a')
    bundle('intercom', 'x', 'x')
    const before = readBundleVersion(dir, 'calendar')
    bundle('intercom', 'y', 'y')
    expect(readBundleVersion(dir, 'calendar')).toBe(before)
    bundle('calendar', 'b', 'a')
    expect(readBundleVersion(dir, 'calendar')).not.toBe(before)
    expect(before).toMatch(/^2\.0\.0\+[0-9a-f]{12}$/)
  })
})
