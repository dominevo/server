import type { ConfigSectionWithValues } from '../../../types/config-ui'

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

/** Where an `addon-action-button` field sends its call. */
export interface AddonActionTarget {
  readonly addonId: string
  readonly action: string
}

/**
 * Find the `addon-action-button` field a device-page click came from. The
 * form layer reports only `(action, key)`; the owning addon is on the field,
 * so the dispatcher resolves it from the merged schema (fields nest inside
 * groups and sub-tabs). `null` when no such field exists. The walk descends
 * only into array-valued properties (a group's `fields`, a tab's field lists).
 */
export function findAddonActionTarget(
  sections: readonly ConfigSectionWithValues[],
  action: string,
  key: string,
): AddonActionTarget | null {
  const walk = (nodes: readonly unknown[]): AddonActionTarget | null => {
    for (const node of nodes) {
      if (!isRecord(node)) continue
      const rec = node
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

/** The slice of the tRPC client the dispatch needs. */
export interface AddonCustomClient {
  readonly addons: {
    readonly custom: {
      readonly mutate: (args: {
        addonId: string
        action: string
        input: unknown
      }) => Promise<unknown>
    }
  }
}

/** Run an addon action; a rejection reaches the caller (the button status line). */
export function dispatchAddonAction(
  client: AddonCustomClient,
  target: AddonActionTarget,
  input: unknown,
): Promise<unknown> {
  return client.addons.custom.mutate({
    addonId: target.addonId,
    action: target.action,
    input,
  })
}
