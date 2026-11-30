/**
 * useFaceGalleryLiveRefresh — refresh every `faceGallery.*` query when the
 * backend reports a gallery mutation, instead of waiting for the 30 s
 * `listRecentFaces` poll fallback (`refetchInterval: 30_000` in
 * `UnassignedFaces.tsx`).
 *
 * A thin binding of the shared `useEventInvalidation`: one category, one
 * query root, a 2 s window (a delete of an assigned face fires twice —
 * unassigned + deleted). No invalidation on mount: the queries have just
 * fetched, and the poll fallback covers a dropped event.
 */
import { useEventInvalidation } from '@dominevo/ui-library'
import { EventCategory } from '@dominevo/types'

const FACE_GALLERY_PATH = ['faceGallery']
const CATEGORIES = [EventCategory.PipelineAnalyticsFaceGalleryChanged]
const DEBOUNCE_MS = 2_000

export function useFaceGalleryLiveRefresh(): void {
  useEventInvalidation(FACE_GALLERY_PATH, CATEGORIES, { debounceMs: DEBOUNCE_MS, initial: false })
}
