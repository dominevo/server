import type { Track } from '@dominevo/types'
import {
  DataTable,
  ErrorBox,
  formatLocaleDateTime,
  formatLocaleFixed,
  Skeleton,
  useDeviceProxy,
  useSystem,
} from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * The points of one kept track. The list is read `slim` — no trajectory on any row — so the
 * points of the ONE opened row are read with `getTrack` (planning#1742).
 */

export function formatTimestamp(ts: number): string {
  return formatLocaleDateTime(ts, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function PositionCell({ children }: { readonly children: ReactNode }) {
  return <span className="font-mono text-caption text-foreground-subtle">{children}</span>
}

export function PositionsTable({ positions }: { readonly positions: Track['positions'] }) {
  const { t } = useTranslation()
  return (
    <DataTable
      rows={positions}
      maxBodyHeight="max-h-48"
      minWidthPx={320}
      className="bg-surface-hover/30"
      columns={[
        {
          mobile: 'hidden',
          key: 'index',
          header: '#',
          render: (_pos, idx) => <PositionCell>{idx + 1}</PositionCell>,
        },
        {
          mobile: 'keep',
          key: 'x',
          header: 'X',
          render: (pos) => <PositionCell>{formatLocaleFixed(pos.x, 3)}</PositionCell>,
        },
        {
          mobile: 'keep',
          key: 'y',
          header: 'Y',
          render: (pos) => <PositionCell>{formatLocaleFixed(pos.y, 3)}</PositionCell>,
        },
        {
          mobile: 'primary',
          key: 'time',
          header: t('device.tracksTab.time', 'Time'),
          render: (pos) => <PositionCell>{formatTimestamp(pos.timestamp)}</PositionCell>,
        },
      ]}
    />
  )
}

export function KeptTrackPositions({
  deviceId,
  trackId,
}: {
  readonly deviceId: number
  readonly trackId: string
}) {
  const { t } = useTranslation()
  const system = useSystem()
  const dev = useDeviceProxy(system.trpcClient, deviceId)
  const { data, isError, isPending } = useQuery({
    queryKey: ['device', deviceId, 'pipelineAnalytics.getTrack', trackId],
    queryFn: async () => (await dev?.pipelineAnalytics?.getTrack({ trackId })) ?? null,
    enabled: !!dev,
    retry: false,
  })

  if (isError) {
    return (
      <ErrorBox
        message={t('device.tracksTab.pointsFailed', 'The points of this track could not be read')}
      />
    )
  }
  if (isPending) return <Skeleton className="h-6 w-full" />
  if (data === null) {
    return (
      <p className="text-caption text-foreground-subtle">
        {t('device.tracksTab.trackGone', 'This track is no longer available')}
      </p>
    )
  }
  return <PositionsTable positions={data.positions} />
}
