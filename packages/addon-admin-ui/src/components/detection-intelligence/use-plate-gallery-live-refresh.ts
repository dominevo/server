/**
 * usePlateGalleryLiveRefresh — refresh every `plateGallery.*` query when the
 * backend reports a plate-gallery mutation, instead of waiting for the
 * `listPlates` poll fallback (`refetchInterval: 30_000` in `RecentPlates.tsx`).
 *
 * A thin binding of the shared `useEventInvalidation`, the twin of
 * `use-face-gallery-live-refresh.ts`.
 */
import { useEventInvalidation } from '@dominevo/ui-library'
import { EventCategory } from '@dominevo/types'

const PLATE_GALLERY_PATH = ['plateGallery']
const CATEGORIES = [EventCategory.PipelineAnalyticsPlateGalleryChanged]
const DEBOUNCE_MS = 2_000

export function usePlateGalleryLiveRefresh(): void {
  useEventInvalidation(PLATE_GALLERY_PATH, CATEGORIES, { debounceMs: DEBOUNCE_MS, initial: false })
}
