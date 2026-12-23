/**
 * The frozen notification contents on the media storage (planning#1502): the same location the
 * review frames use, addressed `review-sets/content/<id>.json`. The storage is read when used, so
 * a content frozen before it resolved fails by name and the push goes without a content reference.
 */
import type { MediaBlobStorage } from '../pipeline-analytics/location-aware-media-storage.js'
import { contentSetBlobPath } from './content-set.js'
import { REVIEW_MEDIA_LOCATION } from './review-set.js'
import type { ContentSetBlobs } from './review-set-store.js'

export function contentSetBlobsOn(storage: () => MediaBlobStorage | null): ContentSetBlobs {
  const need = (): MediaBlobStorage => {
    const resolved = storage()
    if (resolved === null) throw new Error('media storage is not resolved yet')
    return resolved
  }
  const at = (id: string): { location: string; relativePath: string } => ({
    location: REVIEW_MEDIA_LOCATION,
    relativePath: contentSetBlobPath(id),
  })
  return {
    write: (id, bytes) => need().write({ ...at(id), data: bytes }),
    read: (id) => need().read(at(id)),
    delete: (id) => need().delete(at(id)),
  }
}
