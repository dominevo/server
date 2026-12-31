import type { DiscardedTrack } from '@dominevo/types'
import {
  Badge,
  Button,
  ErrorBox,
  MediaGrid,
  SECTION_BODY,
  SectionCard,
  Skeleton,
  useSystem,
} from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Device } from '../../hooks/useDevice'
import { CameraName } from './camera-name'
import { DiscardQueueCard, type SavedLabel } from './DiscardQueueCard'

const QUEUE_SIZE = 20

interface DiscardLabelQueueProps {
  /** `null` = every camera. */
  readonly deviceId: number | null
  readonly devices: readonly Device[]
  /** The page's Refresh counter. */
  readonly refreshToken: number
  /** A label changed: the report's figures are stale. */
  readonly onLabelled: () => void
}

/** A card a label was sent for. It stays on screen whatever a later read answers. */
interface HandledCard {
  readonly track: DiscardedTrack
  /** Where it sat, so a new read puts it back there. */
  readonly index: number
  readonly saved: SavedLabel | undefined
  /** The hub had no record to label: nothing is left to do on it. */
  readonly gone: boolean
}

type HandledCards = Readonly<Record<string, HandledCard>>

const keyOf = (track: DiscardedTrack): string => `${track.deviceId}:${track.trackId}`

/** The batch just read, with the handled cards it no longer lists put back in place. */
function withHandled(
  read: readonly DiscardedTrack[],
  handled: HandledCards,
): readonly DiscardedTrack[] {
  const listed = new Set(read.map(keyOf))
  return Object.values(handled)
    .filter((card) => !listed.has(keyOf(card.track)))
    .sort((a, b) => a.index - b.index)
    .reduce<readonly DiscardedTrack[]>(
      (cards, card) => cards.toSpliced(card.index, 0, card.track),
      read,
    )
    .slice(0, QUEUE_SIZE)
}

/**
 * The batch is read once and then left alone: a labelled card stays where it is, and only
 * "load the next" reads a new one. The page's Refresh reads again and keeps the handled cards.
 */
export function DiscardLabelQueue({
  deviceId,
  devices,
  refreshToken,
  onLabelled,
}: DiscardLabelQueueProps) {
  const { t } = useTranslation()
  const system = useSystem()
  const [handled, setHandled] = useState<HandledCards>({})
  const queue = useQuery({
    queryKey: ['discard-label-queue', deviceId],
    queryFn: () =>
      system.trpcClient.pipelineAnalytics.listDiscardLabelQueue.query({
        ...(deviceId === null ? {} : { deviceId }),
        limit: QUEUE_SIZE,
      }),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  })
  const { refetch } = queue
  const seenRefresh = useRef(refreshToken)
  useEffect(() => {
    if (refreshToken === seenRefresh.current) return
    seenRefresh.current = refreshToken
    void refetch()
  }, [refreshToken, refetch])

  const tracks = withHandled(queue.data ?? [], handled)
  const left = tracks.filter((track) => {
    const card = handled[keyOf(track)]
    if (card?.gone) return false
    return (card?.saved ? card.saved.label : track.discard.label) === undefined
  }).length
  const handle = (card: HandledCard) =>
    setHandled((prev) => ({ ...prev, [keyOf(card.track)]: card }))

  const loadNext = async () => {
    const read = await refetch()
    if (read.isSuccess) setHandled({})
  }

  return (
    <SectionCard
      headingId="discard-queue"
      title={t('pipeline.discarded.queueTitle')}
      actions={
        queue.data !== undefined &&
        tracks.length > 0 && (
          <Badge variant="warning" style="outline" dashed>
            {t('pipeline.discarded.toLook', { count: left })}
          </Badge>
        )
      }
    >
      <div className={`${SECTION_BODY} space-y-3`}>
        {deviceId !== null && (
          <p className="text-sm font-semibold text-foreground">
            <CameraName deviceId={deviceId} devices={devices} />
          </p>
        )}
        <p className="text-caption text-foreground-subtle">{t('pipeline.discarded.queueHint')}</p>
        {queue.isError && <ErrorBox message={t('pipeline.discarded.queueFailed')} />}
        {queue.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : queue.data === undefined ? null : (
          <MediaGrid
            status={tracks.length === 0 ? 'empty' : 'ready'}
            emptyMessage={t('pipeline.discarded.queueEmpty')}
            className="grid-cols-1 sm:grid-cols-2 xl:grid-cols-4"
          >
            {tracks.map((track, index) => (
              <DiscardQueueCard
                key={keyOf(track)}
                track={track}
                saved={handled[keyOf(track)]?.saved}
                devices={deviceId === null ? devices : null}
                onSaved={(saved) => {
                  handle({ track, index, saved, gone: false })
                  onLabelled()
                }}
                onGone={() =>
                  handle({ track, index, saved: handled[keyOf(track)]?.saved, gone: true })
                }
              />
            ))}
          </MediaGrid>
        )}
        {tracks.length > 0 && left === 0 && (
          <Button size="sm" onClick={() => void loadNext()} disabled={queue.isFetching}>
            {t('pipeline.discarded.loadNext')}
          </Button>
        )}
      </div>
    </SectionCard>
  )
}
