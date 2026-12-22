import type { CompositionFieldsFeature } from '../composition.js'
import type { CustomizeStored } from './stored.js'

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([key, inner]) => [key, sortKeys(inner)]),
  )
}

/** Key order is not part of the stored contract. Array order is. */
export function normalizeStored(stored: CustomizeStored): unknown {
  return sortKeys(stored)
}

export function sameStored(a: CustomizeStored, b: CustomizeStored): boolean {
  return JSON.stringify(normalizeStored(a)) === JSON.stringify(normalizeStored(b))
}

/**
 * Two features link the same things. Whether a reading is switched on
 * (`enabled`, `offFields`) says nothing about what it is linked to, so a row
 * switched off still reads back as the source link it is.
 */
export function sameLinks(a: CompositionFieldsFeature, b: CompositionFieldsFeature): boolean {
  return sameStored(wrap(a), wrap(b))
}

function wrap(feature: CompositionFieldsFeature): CustomizeStored {
  const { enabled: _enabled, offFields: _offFields, ...links } = feature
  return { family: 'composition', target: { addonId: 't', stableId: 't' }, feature: links }
}
