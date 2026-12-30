/** The last things some cameras saw. */
import type { RecentTracksPage } from '@dominevo/types'
import { useDashboardHost } from './host'
import { SAFETY_READ_MS } from './safety-read'
import { useWidgetRead, type WidgetRead } from './widget-read'

export type Sighting = RecentTracksPage['tracks'][number]

const SIGHTINGS = 12

/** `cameraIds` are ones the person may see: the hub refuses the whole read for one that is not. */
export function useSightings(cameraIds: readonly number[]): WidgetRead<readonly Sighting[]> {
  const client = useDashboardHost().useHub()
  return useWidgetRead({
    key: ['sightings', ...cameraIds],
    read: async () => {
      const page = await client.pipelineAnalytics.listRecentTracks.query({
        deviceIds: [...cameraIds],
        limit: SIGHTINGS,
        projection: 'slim',
        // Nobody saw those: a sound, or a door that says it opened.
        excludeSources: ['sensor', 'audio'],
      })
      return page.tracks
    },
    everyMs: SAFETY_READ_MS,
    enabled: cameraIds.length > 0,
  })
}
