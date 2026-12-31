/** The last things some cameras saw, as both the web widget and the phone app tell them. Pure. */
import type { RecentTracksPage } from '@dominevo/types'
import type { TileRead } from '../data/page-tiles'
import { midnight } from './agenda'

/** What is told of a track, whatever else its row carries. */
export type Sighting = Pick<
  RecentTracksPage['tracks'][number],
  'trackId' | 'deviceId' | 'className' | 'label' | 'subLabel' | 'lastSeen' | 'active'
>

export type SightedCameras =
  | { readonly status: 'pending' | 'failed' | 'gone' }
  | { readonly status: 'ok'; readonly names: ReadonlyMap<number, string> }

/** The ones this person may see, known only when the hub answered for all of them. */
export function camerasOf(
  ids: readonly number[],
  tileOf: (deviceId: number) => TileRead,
): SightedCameras {
  const reads = ids.map((id) => ({ id, read: tileOf(id) }))
  const missing = (['pending', 'failed'] as const).find((status) =>
    reads.some(({ read }) => read.status === status),
  )
  if (missing) return { status: missing }
  const names = new Map(
    reads.flatMap(({ id, read }) => (read.status === 'ok' ? [[id, read.tile.name] as const] : [])),
  )
  return names.size === 0 ? { status: 'gone' } : { status: 'ok', names }
}

/** The time of today, and the day of any other. */
export function momentOf(ms: number, now: number, language: string): string {
  const time = { hour: '2-digit', minute: '2-digit' } as const
  const day = { day: 'numeric', month: 'short' } as const
  const options = ms >= midnight(now) ? time : day
  return new Intl.DateTimeFormat(language, options).format(ms)
}
