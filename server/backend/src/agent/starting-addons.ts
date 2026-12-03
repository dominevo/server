import type { RegisteredAddonManifest } from '@dominevo/server/system'

/**
 * The in-process addons of the agent's main process that are INSIDE `initialize()`.
 *
 * An addon enters `loadedAddons` only after `initialize()` returns, but its own init may already
 * call the hub (a stamped `$hub-cap-fwd` forward), and the hub keeps the stamp only for an addon
 * the node's registration lists. So a starting addon is listed with no capabilities (it provides
 * none yet) and the registration is sent before init begins. This set is kept apart from
 * `loadedAddons` on purpose: `onHubReachable` and switch rehydration walk `loadedAddons` and must
 * never touch an instance that has not finished init.
 */
export interface StartingAddons {
  /** The addon is about to run `initialize()`: list it and send the registration. */
  begin(addonId: string): void
  /** `initialize()` returned and the addon is in `loadedAddons`: it is listed from there. */
  finish(addonId: string): void
  /** Starting failed: stop listing it and send the registration again (nothing if it was not listed). */
  fail(addonId: string): void
}

export interface StartingAddonsRegistry extends StartingAddons {
  ids(): readonly string[]
}

export function createStartingAddons(trigger: (reason: string) => void): StartingAddonsRegistry {
  const starting = new Set<string>()
  return {
    ids: () => [...starting],
    begin(addonId) {
      starting.add(addonId)
      trigger(`core ${addonId} starting`)
    },
    finish(addonId) {
      starting.delete(addonId)
    },
    fail(addonId) {
      if (!starting.delete(addonId)) return
      trigger(`core ${addonId} failed to start`)
    },
  }
}

/** The manifest entries of the starting addons the node does not already list. */
export function startingAddonEntries(
  startingIds: readonly string[],
  listed: readonly RegisteredAddonManifest[],
): readonly RegisteredAddonManifest[] {
  const known = new Set(listed.map((entry) => entry.addonId))
  return startingIds
    .filter((addonId) => !known.has(addonId))
    .map((addonId) => ({ addonId, capabilities: [] }))
}
