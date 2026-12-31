/** The last things the cameras of a widget saw: a strip of pictures, or one line where that is all. */
import { eventKindLabel } from '@dominevo/types'
import type { WidgetRead } from '../../dashboards/data/widget-read'
import { momentOf, type SightedCameras, type Sighting } from '../../dashboards/model/sightings'
import { textSetting } from '../../dashboards/model/widget-name'
import type { EventsTileData, SightingItem } from '../tiles/EventsTile'
import { drawingSize, type MapContext } from './context'
import type { Drawn } from './drawn'
import { quietTile } from './plain'
import { stateOf } from './state'

export interface EventsReads {
  readonly cameras: SightedCameras
  readonly seen: WidgetRead<readonly Sighting[]>
  /** The phone's: its language and its region. */
  readonly locale: string
  readonly now: number
  /** Reads the page again, the cameras with it. */
  readonly reload: () => void
}

export type EventsDrawn =
  | { readonly kind: 'card'; readonly data: EventsTileData; readonly retry?: () => void }
  | { readonly kind: 'line'; readonly drawn: Drawn; readonly retry?: () => void }

const NOTE = {
  pending: 'dashboardsApp.tile.loading',
  gone: 'dashboardsApp.tile.gone',
  denied: 'dashboardsApp.tile.gone',
  failed: 'dashboardsApp.events.retry',
  none: 'dashboardsApp.events.none',
} as const

/** Why there is nothing to list; none where there is something. */
function noteOf({ cameras, seen }: EventsReads): keyof typeof NOTE | null {
  if (cameras.status === 'gone' || seen.status === 'denied') {
    return cameras.status === 'gone' ? 'gone' : 'denied'
  }
  if (cameras.status === 'failed' || seen.status === 'failed') return 'failed'
  if (seen.status !== 'ok') return 'pending'
  return seen.data.length === 0 ? 'none' : null
}

function itemsOf(context: MapContext, reads: EventsReads): readonly SightingItem[] {
  const { cameras, seen, now } = reads
  if (cameras.status !== 'ok' || seen.status !== 'ok') return []
  const several = cameras.names.size > 1
  const kinds = context.language === 'it' ? 'it' : 'en'
  return seen.data.map((one) => {
    const kind = one.subLabel ?? eventKindLabel(one.label ?? one.className, kinds)
    const caption = `${momentOf(one.lastSeen, now, reads.locale)} ${kind}`
    const camera = cameras.names.get(one.deviceId) ?? ''
    return {
      // While somebody is still there the picture may not be kept yet: asked again at the end.
      key: `${one.trackId}:${String(one.active)}`,
      trackId: one.trackId,
      deviceId: one.deviceId,
      caption,
      ...(several && { camera }),
      label: `${caption}, ${camera}`,
    }
  })
}

/** What a press reads again, where something could not be read. */
function retryOf({ cameras, seen, reload }: EventsReads): (() => void) | undefined {
  if (cameras.status === 'failed') return reload
  return seen.status === 'failed' ? seen.retry : undefined
}

/** How many pictures a card of these cells shows. */
const fitting = (w: number, h: number): number => (w >= 4 ? 3 : 2) * (h - 1)

export function eventsDrawn(context: MapContext, reads: EventsReads): EventsDrawn {
  const { widget, size, text } = context
  const name = textSetting(widget, 'title') ?? text('dashboardsApp.widget.camera-events')
  const why = noteOf(reads)
  const note = why === null ? undefined : text(NOTE[why])
  const items = itemsOf(context, reads)
  const retry = why === 'failed' ? retryOf(reads) : undefined
  const old = context.stale || (reads.seen.status === 'ok' && reads.seen.stale === true)
  const aged = { ...context, stale: old && reads.seen.status !== 'pending' }
  const again = retry === undefined ? {} : { retry }
  if (size.w < 2 || size.h < 2) {
    const [last] = items
    const line = note ?? last?.caption ?? ''
    return { kind: 'line', drawn: quietTile(aged, { name, line, icon: 'scan-eye' }), ...again }
  }
  const { cameras } = reads
  const only =
    cameras.status === 'ok' && cameras.names.size === 1 ? [...cameras.names.values()] : []
  return {
    kind: 'card',
    data: {
      ...stateOf(aged, 'ok'),
      size: drawingSize(size, size.h),
      name,
      nameHidden: widget.look?.title === 'hidden',
      ...(only[0] !== undefined && { corner: only[0] }),
      ...(note !== undefined && { note }),
      items: items.slice(0, fitting(size.w, size.h)),
      noPicture: text('dashboardsApp.tile.noPicture'),
    },
    ...again,
  }
}
