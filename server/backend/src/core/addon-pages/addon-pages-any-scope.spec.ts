/**
 * AddonPagesService serves the bundle of an addon installed under ANY npm scope
 * (planning#868): the package directory comes from the addon id the package
 * declares, not from a hardcoded `@dominevo/addon-<id>` path.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { IAddonPageProvider, IScopedLogger } from '@dominevo/types'
import { AddonPagesService } from './addon-pages.service'
import { CapabilityService } from '../capability/capability.service'
import { ConfigService } from '../config/config.service'
import { LoggingService } from '../logging/logging.service'

/** A test double standing in for a service the spec does not exercise. */
function stubOf<T extends object>(ctor: { readonly prototype: T }, members: object): T {
  const instance: T = Object.create(ctor.prototype)
  for (const [key, value] of Object.entries(members)) {
    Object.defineProperty(instance, key, { value, writable: true, configurable: true })
  }
  return instance
}

function buildService(dataPath: string, addonId: string): AddonPagesService {
  const noop = (): void => {}
  const logger: IScopedLogger = {
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    child: () => logger,
    withTags: () => logger,
  }
  const provider: IAddonPageProvider = { id: addonId, listPages: () => [] }
  return new AddonPagesService(
    stubOf(LoggingService, { createLogger: () => logger }),
    stubOf(ConfigService, { get: () => dataPath }),
    stubOf(CapabilityService, {
      getCollection: (cap: string) => (cap === 'addon-pages-source' ? [provider] : []),
    }),
  )
}

describe('AddonPagesService.resolveBundle — any npm scope', () => {
  let dataPath: string

  beforeEach(() => {
    dataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'addon-pages-scope-'))
  })
  afterEach(() => fs.rmSync(dataPath, { recursive: true, force: true }))

  function install(pkg: string, addonId: string): string {
    const dir = path.join(dataPath, 'addons', pkg)
    fs.mkdirSync(path.join(dir, 'dist', 'pages'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: pkg, version: '1.0.0', dominevo: { addons: [{ id: addonId }] } }),
    )
    fs.writeFileSync(path.join(dir, 'dist', 'pages', 'main.js'), '//')
    return dir
  }

  it('serves a page bundle of an addon installed at addons/@other/addon-x', () => {
    const dir = install('@other/addon-x', 'series-scraper')
    const service = buildService(dataPath, 'series-scraper')
    expect(service.resolveBundle('series-scraper', 'pages/main.js')).toBe(
      path.join(dir, 'dist', 'pages', 'main.js'),
    )
  })

  it('still serves a first-party addon from @dominevo/addon-<id>', () => {
    const dir = install('@dominevo/addon-benchmark', 'benchmark')
    const service = buildService(dataPath, 'benchmark')
    expect(service.resolveBundle('benchmark', 'pages/main.js')).toBe(
      path.join(dir, 'dist', 'pages', 'main.js'),
    )
  })

  it('refuses when no installed package declares the addon', () => {
    const service = buildService(dataPath, 'ghost')
    expect(service.resolveBundle('ghost', 'pages/main.js')).toBeNull()
  })
})
