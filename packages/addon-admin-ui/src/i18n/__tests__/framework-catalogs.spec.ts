import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearFrameworkStore, sourceHash, vocabTextFor, type Phrase } from '@dominevo/types'
import i18n from '../index'
import { loadFrameworkCatalogs, switchUiLanguage, type CatalogLoaders } from '../framework-catalogs'

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

function productSources(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '__tests__')
      continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) productSources(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.spec\./.test(entry.name)) out.push(full)
  }
  return out
}

const FRESH: Phrase = { key: 'caps:switch.on', en: 'Turn on' }
const STALE: Phrase = { key: 'caps:switch.off', en: 'Turn off' }
const UNSOURCED: Phrase = { key: 'caps:switch.toggle', en: 'Toggle' }

/** Three Italian texts: one made from today's English, one from an older English, one with no record. */
function fakeFiles(): CatalogLoaders {
  const file = (value: Record<string, string>) => () => Promise.resolve(value)
  return {
    '../../../types/i18n/caps/en.json': file({
      'switch.on': FRESH.en,
      'switch.off': STALE.en,
      'switch.toggle': UNSOURCED.en,
    }),
    '../../../types/i18n/caps/it.json': file({
      'switch.on': 'Accendi',
      'switch.off': 'Spegni (vecchio)',
      'switch.toggle': 'Alterna',
    }),
    '../../../types/i18n/caps/sources/it.json': file({
      'switch.on': sourceHash(FRESH.en),
      'switch.off': sourceHash('Turn it off'),
    }),
  }
}

afterEach(async () => {
  clearFrameworkStore()
  await i18n.changeLanguage('en')
})

describe('admin framework catalog loader', () => {
  it('serves a translation made from the current English', async () => {
    await loadFrameworkCatalogs('it', fakeFiles())
    expect(vocabTextFor('it').text(FRESH)).toBe('Accendi')
  })

  it('falls back to English for a stale translation and for one with no source record', async () => {
    await loadFrameworkCatalogs('it', fakeFiles())
    expect(vocabTextFor('it').text(STALE)).toBe('Turn off')
    expect(vocabTextFor('it').text(UNSOURCED)).toBe('Toggle')
  })

  it('loads nothing for English: the phrase carries it', async () => {
    await loadFrameworkCatalogs('en', fakeFiles())
    expect(vocabTextFor('it').text(FRESH)).toBe('Turn on')
  })

  it('reads the real catalogs of the package', async () => {
    await loadFrameworkCatalogs('it')
    const italian = vocabTextFor('it').text({ key: 'caps:switch.noun', en: 'Switch' })
    expect(italian).not.toBe('Switch')
  })

  it('has the new language painted before the switch resolves', async () => {
    await i18n.changeLanguage('en')
    expect(vocabTextFor('it').text({ key: 'caps:switch.noun', en: 'Switch' })).toBe('Switch')
    await switchUiLanguage('it')
    expect(i18n.language).toBe('it')
    expect(vocabTextFor('it').text({ key: 'caps:switch.noun', en: 'Switch' })).not.toBe('Switch')
  })

  it('announces the language even when its catalogs fail to load, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const broken: CatalogLoaders = {
        ...fakeFiles(),
        '../../../types/i18n/caps/it.json': () => Promise.reject(new Error('offline')),
      }
      await switchUiLanguage('it', broken)
      expect(i18n.language).toBe('it')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('it not loaded'))
      expect(vocabTextFor('it').text(FRESH)).toBe('Turn on')
    } finally {
      warn.mockRestore()
    }
  })

  it('lets a slower, older switch finish without overriding the newer one', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow: CatalogLoaders = Object.fromEntries(
      Object.entries(fakeFiles()).map(([file, load]) => [
        file,
        async () => {
          await gate
          return load()
        },
      ]),
    )
    const older = switchUiLanguage('it', slow)
    await switchUiLanguage('fr', {})
    release()
    await older
    expect(i18n.language).toBe('fr')
  })

  it('is the only file of any package that imports the framework catalog JSON', () => {
    // A Module Federation remote that imported the JSON itself would bundle its own copy
    // and miss the host's language switch; it reads the types store instead.
    const importers = fs
      .readdirSync(PACKAGES_DIR)
      .flatMap((pkg) => {
        const src = path.join(PACKAGES_DIR, pkg, 'src')
        return fs.existsSync(src) ? productSources(src) : []
      })
      .filter((file) =>
        /(?:from|import|glob)\s*\(?\s*\[?\s*['"][^'"]*types\/i18n\//.test(
          fs.readFileSync(file, 'utf8'),
        ),
      )
      .map((file) => path.relative(PACKAGES_DIR, file))
    expect(importers).toEqual(['addon-admin-ui/src/i18n/framework-catalogs.ts'])
  }, 60_000) // reads every package's sources
})
