/** Fills what holds it: the cover of what plays, or the icon of the player and why there is none. */
import { cn, MediaArtwork, mediaArtworkOf, Skeleton } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { NotReadLink } from '../TileLink'
import type { CoverRead } from './use-cover'

export interface CoverProps {
  readonly cover: CoverRead
  /** The icon of the device in its tone, where there is no picture. */
  readonly icon: ReactNode
  /** What stands on it needs the colour of the tile where there is no picture. */
  readonly plain?: boolean
}

export function Cover({ cover, icon, plain = false }: CoverProps): ReactNode {
  const { on, read, status, picture, waits, onBroken } = cover
  const { t } = useTranslation()
  return (
    <div
      onErrorCapture={onBroken}
      aria-busy={waits}
      className={cn(
        'relative grid min-h-0 flex-1 place-items-center overflow-hidden',
        !plain && 'bg-surface-hover',
      )}
    >
      {waits ? (
        <Skeleton className="h-full w-full rounded-none" />
      ) : status && picture !== null ? (
        <MediaArtwork
          kind={mediaArtworkOf(status)}
          on
          imageUrl={picture}
          className="h-full w-full rounded-none"
        />
      ) : (
        <div className="grid justify-items-center gap-1.5 text-xs text-foreground-muted">
          {icon}
          {on && read.status === 'denied' && <p>{t('dashboards.tile.unavailable')}</p>}
          {on && read.status === 'failed' && <NotReadLink onPress={read.retry} />}
        </div>
      )}
    </div>
  )
}
