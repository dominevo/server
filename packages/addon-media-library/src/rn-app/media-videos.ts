/**
 * media-videos — the Videos section's pure rules: which home badge a "recently added" entry wears,
 * and the date a video row shows.
 */
import type { MediaItemSummary, MediaRecentEntry } from './media-model.js'

/** The home badge of a recently-added entry: an album with new videos says so, a series says episodes. */
export function recentBadgeKey(
  item: Pick<MediaRecentEntry, 'kind' | 'reason'>,
): 'media.home.newVideos' | 'media.home.newEpisodes' | null {
  if (item.reason !== 'newEpisodes') return null
  return item.kind === 'album' ? 'media.home.newVideos' : 'media.home.newEpisodes'
}

/** The day a video was published, in the viewer's language; `null` when the hub gave no date. */
export function publishedLabel(
  item: Pick<MediaItemSummary, 'publishedAt'>,
  language: string,
): string | null {
  const at = item.publishedAt
  if (at === null || at === undefined) return null
  return new Date(at).toLocaleDateString(language, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}
