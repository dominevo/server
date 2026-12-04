/**
 * Hub migrations whose code was removed (planning#916). A fresh install builds the end state each
 * one produced, so the code is gone; an install that applied one still has its ledger row.
 * The row is part of the known history, never "newer than this build": it raises no
 * `skipped-newer` verdict and no alert. Ids are never reused.
 */
export const RETIRED_HUB_MIGRATION_IDS: readonly string[] = [
  'hub/2026-11-02-addon-settings-node-id',
  'hub/2026-11-02-integration-addon-id-bare',
  'hub/2026-11-02-records-owner-group-to-addon',
  'hub/2026-11-05-drop-integration-settings',
  'hub/2026-11-06-addon-settings-bare-rows',
  'hub/2026-11-06-drop-legacy-integrations-and-storage-locations',
  'hub/2026-11-08-storage-locations-write-set',
  'hub/2026-11-12-drop-retired-settings-shells',
  'hub/2026-11-12-drop-retired-vec-object-clip',
  'hub/2026-11-22-device-transitions-commands-only',
  'hub/2026-12-03-records-group-owner-rehome',
]

/** The ids a catalogue knows: its own and the retired ones. */
export function knownHubMigrationIds(
  catalogue: readonly { readonly meta: { readonly id: string } }[],
): ReadonlySet<string> {
  return new Set([...catalogue.map((m) => m.meta.id), ...RETIRED_HUB_MIGRATION_IDS])
}
