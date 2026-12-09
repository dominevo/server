/**
 * Optional addon data folders of a manual backup: pure helpers shared by the
 * "Back up now" dialog and its spec. The folders come from
 * `backup.listLocations` (the `addons-data` row); their sizes are NOT part of
 * that location's own size, so the dialog adds the ticked ones itself.
 */
import type { LocationStatSchema } from '@dominevo/types'
import type { z } from 'zod'

export type BackupLocationStat = z.infer<typeof LocationStatSchema>

export type OptionalDataFolder = NonNullable<BackupLocationStat['optionalFolders']>[number]

/** Folders the operator can tick: declared `optional` and present on disk. */
export function selectableDataFolders(
  locations: readonly BackupLocationStat[] | undefined,
): readonly OptionalDataFolder[] {
  if (locations === undefined) return []
  return locations
    .flatMap((location) => location.optionalFolders ?? [])
    .filter((folder) => folder.present)
}

/** Bytes the ticked folders add on top of the selected locations. */
export function checkedFoldersBytes(
  folders: readonly OptionalDataFolder[],
  checked: ReadonlySet<string>,
): number {
  return folders.reduce((sum, f) => (checked.has(f.id) ? sum + f.sizeBytes : sum), 0)
}

/** The `dataFolders` trigger field: ticked ids in listing order, or undefined when none. */
export function dataFoldersPayload(
  folders: readonly OptionalDataFolder[],
  checked: ReadonlySet<string>,
): string[] | undefined {
  const ids = folders.filter((f) => checked.has(f.id)).map((f) => f.id)
  return ids.length > 0 ? ids : undefined
}
