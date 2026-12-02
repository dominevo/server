import { describe, expect, it } from 'vitest'
import {
  candidateDataRoots,
  formatAddonRootReport,
  inventoryAddonRoots,
  KNOWN_ELECTRON_APP_IDS,
  type AddonRootFs,
  type RivalRootInput,
} from '../addon-root-inventory'

/**
 * "One addon root per node" is only true if a second one is LOUD.
 *
 * Measured on the Mac agent 2026-08-07: four `addons/@dominevo` trees on one
 * disk, holding `addon-pipeline` at 1.2.43 (live), 1.1.70, 1.1.59 and 1.1.1.
 * Every one of those is a true answer to "what version is on the Mac", and an
 * hour was spent on one of the three that no process had loaded since June.
 */

const HOME = '/Users/someone'

function input(overrides: Partial<RivalRootInput> = {}): RivalRootInput {
  return {
    dataDir: `${HOME}/Library/Application Support/@dominevo/desktop/data`,
    activeAddonsDir: `${HOME}/Library/Application Support/@dominevo/desktop/data/addons`,
    homeDir: HOME,
    platform: 'darwin',
    ...overrides,
  }
}

/**
 * A described disk: addons dir → package (`@scope/name` or flat) → version
 * (null = unreadable). A package named in `notAddons` has no dominevo.addons[].
 */
function fakeFs(
  layout: Record<string, Record<string, string | null>>,
  notAddons: readonly string[] = [],
): AddonRootFs {
  const split = (packageDir: string): { dir: string; name: string } | null => {
    for (const dir of Object.keys(layout)) {
      if (packageDir.startsWith(`${dir}/`)) return { dir, name: packageDir.slice(dir.length + 1) }
    }
    return null
  }
  return {
    exists: (dir) => Object.hasOwn(layout, dir),
    listPackages: (addonsDir) => Object.keys(layout[addonsDir] ?? {}),
    declaresAddons: (packageDir) => !notAddons.includes(split(packageDir)?.name ?? ''),
    readVersion: (packageDir) => {
      const found = split(packageDir)
      return found === null ? null : (layout[found.dir]?.[found.name] ?? null)
    },
    realPath: (dir) => dir,
  }
}

const ACTIVE_ADDONS = `${HOME}/Library/Application Support/@dominevo/desktop/data/addons`
const LEGACY_ADDONS = `${HOME}/dominevo-agent-data/addons`
const RETIRED_APP_ADDONS = `${HOME}/Library/Application Support/@dominevo/electron/data/addons`

describe('candidateDataRoots', () => {
  it('covers every Electron app id the product has shipped', () => {
    const roots = candidateDataRoots(input())
    for (const appId of KNOWN_ELECTRON_APP_IDS) {
      expect(roots.some((r) => r.includes(`@dominevo/${appId}`))).toBe(true)
    }
  })

  it('covers the pre-Electron agent data root', () => {
    expect(candidateDataRoots(input())).toContain(`${HOME}/dominevo-agent-data`)
  })

  it('is empty without a home directory rather than scanning from /', () => {
    expect(candidateDataRoots(input({ homeDir: '' }))).toEqual([])
  })
})

describe('inventoryAddonRoots', () => {
  it('says nothing when the machine has exactly one addon root', () => {
    const result = inventoryAddonRoots(
      input(),
      fakeFs({ [ACTIVE_ADDONS]: { '@dominevo/addon-pipeline': '1.2.43' } }),
    )

    expect(result.rivals).toEqual([])
    expect(formatAddonRootReport(result)).toBe('')
  })

  it('reports an abandoned data root, with the versions it would lie about', () => {
    const result = inventoryAddonRoots(
      input(),
      fakeFs({
        [ACTIVE_ADDONS]: { '@dominevo/addon-pipeline': '1.2.43' },
        [LEGACY_ADDONS]: { '@dominevo/addon-pipeline': '1.1.1', '@dominevo/system': '1.1.1' },
      }),
    )

    expect(result.rivals).toHaveLength(1)
    expect(result.rivals[0]?.addonsDir).toBe(LEGACY_ADDONS)
    expect(result.rivals[0]?.packageCount).toBe(2)
    expect(result.rivals[0]?.sample).toContain('@dominevo/addon-pipeline@1.1.1')

    const report = formatAddonRootReport(result)
    expect(report).toContain(LEGACY_ADDONS)
    expect(report).toContain('@dominevo/addon-pipeline@1.1.1')
    // The live root must be named too — a warning that does not say which one
    // IS right sends the reader back to guessing.
    expect(report).toContain(ACTIVE_ADDONS)
  })

  it('reports every rival, not just the first', () => {
    const result = inventoryAddonRoots(
      input(),
      fakeFs({
        [ACTIVE_ADDONS]: { '@dominevo/addon-pipeline': '1.2.43' },
        [LEGACY_ADDONS]: { '@dominevo/addon-pipeline': '1.1.1' },
        [RETIRED_APP_ADDONS]: { '@dominevo/addon-pipeline': '1.1.59' },
      }),
    )

    expect(result.rivals.map((r) => r.addonsDir).toSorted()).toEqual(
      [LEGACY_ADDONS, RETIRED_APP_ADDONS].toSorted(),
    )
  })

  it('does not report a candidate that is the SAME tree as the active root', () => {
    // A symlinked/bind-mounted data root is one root, not two. Crying wolf here
    // trains operators to ignore the warning that matters.
    const fs: AddonRootFs = {
      ...fakeFs({
        [ACTIVE_ADDONS]: { '@dominevo/addon-pipeline': '1.2.43' },
        [LEGACY_ADDONS]: { '@dominevo/addon-pipeline': '1.2.43' },
      }),
      realPath: () => '/real/addons',
    }

    expect(inventoryAddonRoots(input(), fs).rivals).toEqual([])
  })

  it('records a package whose version cannot be read instead of dropping it', () => {
    const result = inventoryAddonRoots(
      input(),
      fakeFs({
        [ACTIVE_ADDONS]: { '@dominevo/addon-pipeline': '1.2.43' },
        [LEGACY_ADDONS]: { '@dominevo/addon-pipeline': null },
      }),
    )

    expect(result.rivals[0]?.sample).toEqual(['@dominevo/addon-pipeline@<unreadable>'])
  })

  it('counts an addon from any npm scope, and ignores a package that declares no addons (planning#868)', () => {
    const result = inventoryAddonRoots(
      input(),
      fakeFs(
        {
          [ACTIVE_ADDONS]: { '@dominevo/addon-pipeline': '1.2.43' },
          [LEGACY_ADDONS]: {
            '@apocaliss92/addon-series-scraper': '0.3.1',
            'plain-addon': '1.0.0',
            '@other/not-an-addon': '5.0.0',
          },
        },
        ['@other/not-an-addon'],
      ),
    )

    expect(result.rivals).toHaveLength(1)
    expect(result.rivals[0]?.packageCount).toBe(2)
    expect(result.rivals[0]?.sample).toEqual([
      '@apocaliss92/addon-series-scraper@0.3.1',
      'plain-addon@1.0.0',
    ])
  })

  it('does not report a rival root that holds no addon at all', () => {
    const result = inventoryAddonRoots(
      input(),
      fakeFs(
        {
          [ACTIVE_ADDONS]: { '@dominevo/addon-pipeline': '1.2.43' },
          [LEGACY_ADDONS]: { '@other/dep': '1.0.0' },
        },
        ['@other/dep'],
      ),
    )
    expect(result.rivals).toEqual([])
  })
})
