/**
 * Resolving a draft asks for each language's lookup ONCE per call, not once per
 * text: the hub resolves every row of every device, and a lookup is not free.
 */
import { describe, expect, it, vi } from 'vitest'
import { SUPPORTED_LOCALES } from '../../../i18n/locales.js'
import { englishLookup } from '../../../i18n/phrase.js'
import { buildHeroModel } from '../build-hero-model.js'
import { resolveHeroModel, resolveHeroRow, type HeroLookups } from '../hero-resolve.js'
import { projectDeviceRow } from '../hero-row.js'
import { NOW } from './hero-test-kit.js'

const draft = buildHeroModel({
  device: { id: 7, type: 'switch', role: null, name: 'Device', online: true },
  caps: ['switch', 'power-meter'],
  features: [],
  slices: {
    switch: { on: true, lastChangedAt: 1 },
    'power-meter': { power: 1500, energy: 2, lastFetchedAt: NOW },
  },
  now: NOW,
  remoteCommands: null,
  access: { canActuate: true },
})

describe('hero resolve', () => {
  it('asks for each locale lookup once per model, whatever the number of texts', () => {
    const lookups = vi.fn<HeroLookups>(() => englishLookup)
    resolveHeroModel(draft, lookups)
    expect(lookups).toHaveBeenCalledTimes(SUPPORTED_LOCALES.length)
  })

  it('and once per row', () => {
    const lookups = vi.fn<HeroLookups>(() => englishLookup)
    resolveHeroRow(projectDeviceRow(draft), lookups)
    expect(lookups).toHaveBeenCalledTimes(SUPPORTED_LOCALES.length)
  })
})
