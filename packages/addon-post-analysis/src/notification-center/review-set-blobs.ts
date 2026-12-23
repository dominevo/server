/**
 * The review set frames on the media storage (planning#1499): a tenant of the `artifacts` class,
 * addressed `review-sets/<deviceId>/<setId>.jpg`. The storage is read when used, so a set asked
 * for before it resolved fails by name and the push goes without a review reference.
 */
import type { MediaBlobStorage } from '../pipeline-analytics/location-aware-media-storage.js'
import { REVIEW_MEDIA_LOCATION, reviewSetBlobPath } from './review-set.js'
import type { ReviewSetBlobs } from './review-set-store.js'

export function reviewSetBlobsOn(storage: () => MediaBlobStorage | null): ReviewSetBlobs {
  const need = (): MediaBlobStorage => {
    const resolved = storage()
    if (resolved === null) throw new Error('media storage is not resolved yet')
    return resolved
  }
  return {
    write: (deviceId, setId, bytes) =>
      need().write({
        location: REVIEW_MEDIA_LOCATION,
        relativePath: reviewSetBlobPath(deviceId, setId),
        data: bytes,
      }),
    read: (deviceId, setId) =>
      need().read({
        location: REVIEW_MEDIA_LOCATION,
        relativePath: reviewSetBlobPath(deviceId, setId),
      }),
    delete: (deviceId, setId) =>
      need().delete({
        location: REVIEW_MEDIA_LOCATION,
        relativePath: reviewSetBlobPath(deviceId, setId),
      }),
  }
}
