/** Who and what some cameras saw last. Each camera is drawn only for who may see it. */
import { eventKindLabel } from '@dominevo/types'
import { Skeleton } from '@dominevo/ui-library'
import { ScanEye } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { mediaOwnerPath, useAuthedImage } from '../../lib/authed-media'
import { vocabLocale } from '../../pages/build/flow/command-vocab'
import { usePageTilesContext } from '../data/page-tiles'
import { type Sighting, useSightings } from '../data/use-sightings'
import { camerasOf, momentOf } from '../model/sightings'
import { ListTile } from './ListTile'
import { MissingTile, NotReadLink } from './TileCard'
import { useMinute } from './use-minute'
import { type CoreWidgetProps, textSetting } from './widget-props'

const PICTURE = 'h-12 w-20 shrink-0 rounded-lg bg-surface-hover'

function Picture({ trackId }: Pick<Sighting, 'trackId'>): ReactNode {
  const { src, failed } = useAuthedImage(mediaOwnerPath('track', trackId))
  if (src !== null) return <img src={src} alt="" className={`${PICTURE} object-cover`} />
  return (
    <span className={`${PICTURE} grid place-items-center text-foreground-subtle`}>
      {failed && <ScanEye className="size-4.5" aria-hidden />}
    </span>
  )
}

interface SightingRowProps {
  readonly sighting: Sighting
  readonly camera: string
  readonly now: number
}

function SightingRow({ sighting, camera, now }: SightingRowProps): ReactNode {
  const { i18n } = useTranslation()
  const { trackId, className, label, subLabel, lastSeen, active } = sighting
  return (
    <li className="flex items-center gap-3 border-b border-border py-1.5 last:border-b-0">
      {/* While somebody is still there the picture may not be kept yet: asked again at the end. */}
      <Picture key={String(active)} trackId={trackId} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-foreground">
          {subLabel ?? eventKindLabel(label ?? className, vocabLocale(i18n.language))}
        </p>
        <p className="truncate text-xs text-foreground-muted">{camera}</p>
      </div>
      <time
        dateTime={new Date(lastSeen).toISOString()}
        className="shrink-0 text-xs tabular-nums text-foreground-muted"
      >
        {momentOf(lastSeen, now, i18n.language)}
      </time>
    </li>
  )
}

export function CameraEventsWidget({ widget }: CoreWidgetProps): ReactNode {
  const { t } = useTranslation()
  const { tileOf, reload } = usePageTilesContext()
  const now = useMinute()
  const cameras = camerasOf(widget.devices, tileOf)
  const names = cameras.status === 'ok' ? cameras.names : new Map<number, string>()
  const seen = useSightings([...names.keys()])
  const name = textSetting(widget, 'title') ?? t('dashboards.widget.camera-events')

  if (cameras.status === 'gone' || seen.status === 'denied') {
    return <MissingTile name={name} line={t('dashboards.tile.unavailable')} />
  }
  if (cameras.status === 'failed' || seen.status === 'failed') {
    const retry = seen.status === 'failed' ? seen.retry : reload
    return <MissingTile icon={ScanEye} name={name} line={<NotReadLink onPress={retry} />} />
  }
  const list = seen.status === 'ok' ? seen.data : null
  return (
    <ListTile icon={ScanEye} name={name} look={widget.look}>
      {list === null ? (
        <Skeleton className="h-full w-full" />
      ) : list.length === 0 ? (
        <p className="text-sm text-foreground-muted">{t('dashboards.events.none')}</p>
      ) : (
        <ul>
          {list.map((one) => (
            <SightingRow
              key={one.trackId}
              sighting={one}
              camera={names.get(one.deviceId) ?? ''}
              now={now}
            />
          ))}
        </ul>
      )}
    </ListTile>
  )
}
