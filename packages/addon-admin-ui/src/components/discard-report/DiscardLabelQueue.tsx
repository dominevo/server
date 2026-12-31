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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Device } from '../../hooks/useDevice'
import { CameraName } from './camera-name'
import { DiscardQueueCard, type SavedLabel } from './DiscardQueueCard'

const QUEUE_SIZE = 20

interface DiscardLabelQueueProps {
  /** `null` = every camera. */
  readonly deviceId: number | null
  readonly devices: readonly Device[]
  readonly canLabel: boolean
  /** A label changed: the report's figures are stale. */
  readonly onLabelled: () => void
}

/**
 * The batch is read once and then left alone: a labelled card stays where it is, and only
 * "load the next" reads a new one.
 */
export function DiscardLabelQueue({
  deviceId,
  devices,
  canLabel,
  onLabelled,
}: DiscardLabelQueueProps) {
  const { t } = useTranslation()
  const system = useSystem()
  const [saved, setSaved] = useState<Readonly<Record<string, SavedLabel>>>({})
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
  const keyOf = (track: { readonly deviceId: number; readonly trackId: string }) =>
    `${track.deviceId}:${track.trackId}`
  const tracks = queue.data ?? []
  const left = tracks.filter((track) => {
    const own = saved[keyOf(track)]
    return (own ? own.label : track.discard.label) === undefined
  }).length

  const loadNext = async () => {
    await queue.refetch()
    setSaved({})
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
            {tracks.map((track) => (
              <DiscardQueueCard
                key={keyOf(track)}
                track={track}
                saved={saved[keyOf(track)]}
                canLabel={canLabel}
                devices={deviceId === null ? devices : null}
                onSaved={(next) => {
                  setSaved((prev) => ({ ...prev, [keyOf(track)]: next }))
                  onLabelled()
                }}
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
