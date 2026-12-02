import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readInstalledAddonVersions } from '../installed-addon-versions'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-addons-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

function pkg(rel: string, content: string): void {
  fs.mkdirSync(path.join(dir, rel), { recursive: true })
  fs.writeFileSync(path.join(dir, rel, 'package.json'), content)
}

describe('readInstalledAddonVersions', () => {
  it('reads scoped and flat installs, and answers null for an unreadable version', () => {
    pkg('@dominevo/addon-a', JSON.stringify({ name: '@dominevo/addon-a', version: '1.2.3' }))
    pkg('addon-b', JSON.stringify({ name: '@dominevo/addon-b', version: '2.0.0' }))
    pkg('@dominevo/addon-c', JSON.stringify({ name: '@dominevo/addon-c' }))
    pkg('@dominevo/addon-d', '{ not json')
    pkg('other', JSON.stringify({ name: 'left-pad', version: '1.0.0' }))
    expect(readInstalledAddonVersions(dir)).toEqual({
      '@dominevo/addon-a': '1.2.3',
      '@dominevo/addon-b': '2.0.0',
      '@dominevo/addon-c': null,
    })
  })

  it('lists an addon from another npm scope and ignores a package that declares no addons (planning#868)', () => {
    pkg(
      '@apocaliss92/addon-series-scraper',
      JSON.stringify({
        name: '@apocaliss92/addon-series-scraper',
        version: '0.3.1',
        dominevo: { addons: [{ id: 'series-scraper' }] },
      }),
    )
    pkg('@other/addon-x', JSON.stringify({ name: '@other/addon-x', version: '1.0.0' }))
    pkg(
      '@other/empty',
      JSON.stringify({ name: '@other/empty', version: '1.0.0', dominevo: { addons: [] } }),
    )
    pkg(
      'flat-addon',
      JSON.stringify({ name: 'flat-addon', version: '2.0.0', dominevo: { addons: [{ id: 'f' }] } }),
    )
    expect(readInstalledAddonVersions(dir)).toEqual({
      '@apocaliss92/addon-series-scraper': '0.3.1',
      'flat-addon': '2.0.0',
    })
  })

  it('answers empty for a missing dir', () => {
    expect(readInstalledAddonVersions(path.join(dir, 'nope'))).toEqual({})
  })
})
