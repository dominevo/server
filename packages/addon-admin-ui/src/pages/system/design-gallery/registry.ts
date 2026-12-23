import { CONTROL_ENTRIES } from './entries-controls'
import { DEVICE_CARD_ENTRIES } from './entries-device-cards'
import { DATA_ENTRIES } from './entries-data'
import { LOOK_ENTRIES } from './entries-look'
import { SURFACE_ENTRIES } from './entries-surfaces'
import type { GalleryEntry } from './gallery-model'

/** Components whose samples are wide: one per row instead of a grid. */
const WIDE: ReadonlySet<string> = new Set([
  'CollapsibleCard',
  'SectionCard',
  'SettingRow',
  'Tabs',
  'Dialog',
  'EmptyState',
  'ErrorBox',
  'Toast',
  'FormSaveBar',
  'PageShell',
  'DataTable',
])

/** Every curated entry, in page order. */
export const GALLERY_ENTRIES: readonly GalleryEntry[] = [
  ...CONTROL_ENTRIES,
  ...SURFACE_ENTRIES,
  ...DATA_ENTRIES,
  ...DEVICE_CARD_ENTRIES,
  ...LOOK_ENTRIES,
].map((entry) => (WIDE.has(entry.component) ? { ...entry, wide: true } : entry))

/** Every catalogue name the gallery draws: a block's own name and what it covers. */
export function drawnNames(
  entries: readonly GalleryEntry[] = GALLERY_ENTRIES,
): ReadonlySet<string> {
  return new Set(entries.flatMap((entry) => [entry.component, ...(entry.covers ?? [])]))
}
