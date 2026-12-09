import type { ConfigSectionWithValues } from '../../../types/config-ui'

/** Where an `addon-action-button` field sends its call. */
export interface AddonActionTarget {
  readonly addonId: string
  readonly action: string
}

/**
 * Find the `addon-action-button` field a device-page click came from. The
 * form layer reports only `(action, key)`; the owning addon is on the field,
 * so the dispatcher resolves it from the merged schema (fields nest inside
 * groups and sub-tabs). `null` when no such field exists.
 */
export function findAddonActionTarget(
  sections: readonly ConfigSectionWithValues[],
  action: string,
  key: string,
): AddonActionTarget | null {
  const walk = (nodes: readonly unknown[]): AddonActionTarget | null => {
    for (const node of nodes) {
      if (typeof node !== 'object' || node === null) continue
      const rec = node as Record<string, unknown>
      if (
        rec['type'] === 'addon-action-button' &&
        rec['key'] === key &&
        rec['action'] === action &&
        typeof rec['addonId'] === 'string'
      ) {
        return { addonId: rec['addonId'], action }
      }
      for (const value of Object.values(rec)) {
        if (Array.isArray(value)) {
          const hit = walk(value)
          if (hit) return hit
        }
      }
    }
    return null
  }
  return walk(sections)
}
