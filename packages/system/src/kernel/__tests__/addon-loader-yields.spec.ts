/**
 * The add-on scan lets the main loop run between two add-ons (planning#1742).
 *
 * A file module is read and compiled without a turn of the loop, so a scan of seventy add-ons
 * was ONE stop of the main process: 3 s at every start of a hub, during which no request was
 * answered and no timer fired. Measured outside the test runner on a workstation under load,
 * 56 built packages (72 add-ons), three runs: one stop of 5.2 to 6.4 s and zero turns of the
 * loop before; a longest stop of 0.40 to 0.51 s (the largest module) and 70 turns after.
 *
 * The test runner's own module loading turns the loop by itself, so a spec that watches the loop
 * passes on the old code too. What is pinned here is the seam: one yield after each add-on.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AddonLoader } from '../addon-loader.js'

const IDS = ['first', 'second', 'third'] as const
const MODULE = 'export default class A { async initialize() {} async shutdown() {} }\n'

let addonsDir: string

function writePackage(name: string, ids: readonly string[]): void {
  const dir = path.join(addonsDir, '@acme', name)
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: `@acme/${name}`,
      version: '1.0.0',
      dominevo: { addons: ids.map((id) => ({ id, entry: `./dist/${id}.mjs` })) },
    }),
  )
  for (const id of ids) fs.writeFileSync(path.join(dir, 'dist', `${id}.mjs`), MODULE)
}

/** A loader that notes how many add-ons were loaded at each yield. */
function watchedLoader(): { readonly loader: AddonLoader; readonly yields: number[] } {
  const yields: number[] = []
  const loader: AddonLoader = new AddonLoader(undefined, {
    yieldToLoop: async () => {
      yields.push(loader.listAddons().length)
    },
  })
  return { loader, yields }
}

beforeEach(() => {
  addonsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-loader-yields-'))
})

afterEach(() => {
  fs.rmSync(addonsDir, { recursive: true, force: true })
})

describe('AddonLoader — the scan yields to the main loop', () => {
  it('yields once after each package of a directory', async () => {
    for (const id of IDS) writePackage(`addon-${id}`, [id])
    const { loader, yields } = watchedLoader()
    await loader.loadFromDirectory(addonsDir)
    expect(yields).toEqual([1, 2, 3])
  })

  it('yields between the add-ons of one package too', async () => {
    writePackage('addon-bundle', IDS)
    const { loader, yields } = watchedLoader()
    await loader.loadFromDirectory(addonsDir)
    expect(yields).toEqual([1, 2, 3])
  })

  it('yields after an add-on that failed to load, and goes on to the next', async () => {
    writePackage('addon-bundle', IDS)
    fs.rmSync(path.join(addonsDir, '@acme', 'addon-bundle', 'dist', 'second.mjs'))
    const { loader, yields } = watchedLoader()
    await loader.loadFromDirectory(addonsDir)
    expect(yields).toHaveLength(3)
    expect(
      loader
        .listAddons()
        .map((a) => a.declaration.id)
        .sort(),
    ).toEqual(['first', 'third'])
  })
})
