import {
  DEFAULT_METADATA_ORDER,
  isKeyedStep,
  isStep,
  providerRow,
  type KeyedStep,
  type MetadataProviderRow,
  type MetadataStep,
} from './settings.js'

/** The settings the provider list replaced; stored by installations that saved before it. */
export const LEGACY_PROVIDER_KEYS = [
  'metadataOrder',
  'metadataLocalEnabled',
  'metadataArrEnabled',
  'metadataTvmazeEnabled',
  'metadataAnilistEnabled',
  'tmdbToken',
  'tvdbApiKey',
  'omdbApiKey',
  'fanartApiKey',
] as const

/** The old keys that held a credential. */
export const LEGACY_SECRET_KEYS = ['tmdbToken', 'tvdbApiKey', 'omdbApiKey', 'fanartApiKey'] as const

const LEGACY_KEY_OF_STEP: Readonly<Record<KeyedStep, string>> = {
  tmdb: 'tmdbToken',
  tvdb: 'tvdbApiKey',
  omdb: 'omdbApiKey',
  fanart: 'fanartApiKey',
}

/** Orders saved by the defaults of earlier versions (TVmaze first, with or without TMDB): they mean "the default". */
const LEGACY_DEFAULT_ORDER = /^local[\s,]+arr[\s,]+tvmaze(?:[\s,]+tmdb)?$/i

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

/** The old order, then every step it left out (those were off). */
function legacyOrder(raw: string): {
  order: MetadataStep[]
  named: ReadonlySet<MetadataStep>
} {
  const trimmed = raw.trim()
  if (trimmed === '' || LEGACY_DEFAULT_ORDER.test(trimmed)) {
    return {
      order: [...DEFAULT_METADATA_ORDER],
      named: new Set(DEFAULT_METADATA_ORDER),
    }
  }
  const named = new Set<MetadataStep>()
  const order: MetadataStep[] = []
  for (const name of trimmed.split(/[\s,]+/)) {
    const step = name.toLowerCase()
    if (isStep(step) && !named.has(step)) {
      named.add(step)
      order.push(step)
    }
  }
  for (const step of DEFAULT_METADATA_ORDER) if (!named.has(step)) order.push(step)
  return { order, named }
}

export function hasLegacyProviderKeys(stored: Readonly<Record<string, unknown>>): boolean {
  return LEGACY_PROVIDER_KEYS.some((key) => stored[key] !== undefined)
}

/**
 * The provider list the old settings meant. `stored` holds RESOLVED values (the keys are plain
 * strings here, moved on into the keychain by the write that stores the rows). A step the old
 * order did not name is off, as it was; a keyed step is on when its key was set.
 */
export function providerRowsFromLegacy(
  stored: Readonly<Record<string, unknown>>,
): MetadataProviderRow[] {
  const { order, named } = legacyOrder(text(stored['metadataOrder']))
  const flags: Readonly<Record<'local' | 'arr' | 'tvmaze' | 'anilist', boolean>> = {
    local: flag(stored['metadataLocalEnabled'], true),
    arr: flag(stored['metadataArrEnabled'], true),
    tvmaze: flag(stored['metadataTvmazeEnabled'], true),
    anilist: flag(stored['metadataAnilistEnabled'], false),
  }
  return order.map((step) => {
    if (step === 'local' || step === 'arr' || step === 'tvmaze' || step === 'anilist') {
      return providerRow(step, { enabled: named.has(step) && flags[step] })
    }
    const apiKey = text(stored[LEGACY_KEY_OF_STEP[step]])
    return providerRow(step, {
      enabled: named.has(step) && apiKey !== '',
      apiKey,
    })
  })
}

/** The old secret key a step's row replaced. */
export function legacyKeyOfStep(step: string): string | undefined {
  return isStep(step) && isKeyedStep(step) ? LEGACY_KEY_OF_STEP[step] : undefined
}

/** Whether the stored row of the step `legacyKey` belonged to holds a key (a marker counts). */
export function rowHoldsKey(rows: readonly MetadataProviderRow[], legacyKey: string): boolean {
  return rows.some((row) => legacyKeyOfStep(row.id) === legacyKey && row.apiKey.trim() !== '')
}

/** A stored list whose keyed row is empty takes the old key of that step; nothing else changes. */
export function fillMissingKeys(
  rows: readonly MetadataProviderRow[],
  stored: Readonly<Record<string, unknown>>,
): MetadataProviderRow[] {
  return rows.map((row) => {
    const legacy = legacyKeyOfStep(row.id)
    const key = legacy === undefined ? '' : text(stored[legacy])
    return row.apiKey.trim() === '' && key !== '' ? { ...row, apiKey: key } : row
  })
}
