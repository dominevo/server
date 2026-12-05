/**
 * use-thumbnail — a node's product picture as a `DataListRow` thumbnail: the node's hub-relative
 * `imageRef` resolved against the connected hub, with the credential the platform needs for it.
 * An older app build may lack the hooks; then the glyph alone is drawn (module-level checks, so a
 * hook is called on every render or on none).
 */
import { useAuthHeaders, useHubUrl, type DataListThumbnail } from '@dominevo/viewer-kit'

const HAS_HUB_HOOKS = typeof useHubUrl === 'function' && typeof useAuthHeaders === 'function'

const passThrough = (path: string): string => path
const noHeaders = (): undefined => undefined

export type ThumbnailFor = (imageRef: string | null | undefined, glyph: string) => DataListThumbnail

export function useThumbnail(): ThumbnailFor {
  /* eslint-disable react-hooks/rules-of-hooks -- HAS_HUB_HOOKS is a module constant: stable per bundle */
  const hubUrl = HAS_HUB_HOOKS ? useHubUrl() : passThrough
  const headersFor = HAS_HUB_HOOKS ? useAuthHeaders() : noHeaders
  /* eslint-enable react-hooks/rules-of-hooks */
  return (imageRef, glyph) => {
    if (imageRef === null || imageRef === undefined || imageRef === '' || !HAS_HUB_HOOKS) {
      return { glyph }
    }
    const uri = hubUrl(imageRef)
    const headers = headersFor(uri)
    return { uri, glyph, ...(headers !== undefined ? { headers } : {}) }
  }
}
