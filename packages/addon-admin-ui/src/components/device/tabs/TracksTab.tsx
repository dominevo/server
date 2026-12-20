import type { DiscardLabel, Track } from '@dominevo/types'
import {
  Button,
  DataTable,
  ErrorBox,
  formatLocaleDateTime,
  formatLocaleFixed,
  formatNumeric,
  Skeleton,
  Switch,
  useDeviceProxy,
  useSystem,
} from '@dominevo/ui-library'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Clock,
  Footprints,
  MapPin,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { DiscardBadge, DiscardLabelActions, DiscardScoreLine } from './DiscardedTrackParts'
import { TrackNotifications } from './TrackNotifications'
import {
  discardedQuery,
  HISTORICAL_LIMIT,
  type HistoricalRowModel,
  mergeHistoricalRows,
} from './track-rows'

/**
 * TracksTab — replaces the legacy TrackTrailTab. Reads from the
 * `pipeline-analytics` cap introduced by P1. A "trail" is just
 * `track.positions[]` on a Track record — no separate concept.
 *
 * Configuration (snapshot interval, retention, etc.) lives on the
 * device settings aggregator through `pipeline-analytics`'s
 * exposesDeviceSettings contribution — not duplicated here.
 */

interface TracksTabProps {
  readonly deviceId: number
  /** The caller holds the labelling permission: discarded tracks then offer "It was real" / "Correct discard". */
  readonly canLabel?: boolean
  /** Start with the unconfirmed tracks shown. */
  readonly initialShowUnconfirmed?: boolean
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDuration(startTime: number): string {
  const seconds = Math.floor((Date.now() - startTime) / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}

function formatTimestamp(ts: number): string {
  return formatLocaleDateTime(ts, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function formatDistance(distance: number): string {
  if (distance < 1) return `${(distance * 100).toFixed(0)}cm`
  return `${formatNumeric(distance, undefined)}m`
}

const CLASS_COLORS: Record<string, string> = {
  person: 'bg-info/15 text-info',
  vehicle: 'bg-warning/15 text-warning',
  animal: 'bg-success/15 text-success',
  package: 'bg-primary/15 text-primary-text',
}

function classColor(cls: string): string {
  return CLASS_COLORS[cls.toLowerCase()] ?? 'bg-foreground-subtle/15 text-foreground-subtle'
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function BackendPendingState({ label }: { readonly label: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center justify-center py-10 text-foreground-subtle">
      <AlertCircle className="h-6 w-6 mb-2 opacity-30" />
      <p className="text-xs">{t('device.tracksTab.backendPending', 'Backend pending')}</p>
      <p className="text-caption mt-0.5 opacity-70">
        {t('device.tracksTab.routeUnavailable', { label })}
      </p>
    </div>
  )
}

function ActiveTrackCard({ track }: { readonly track: Track }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <div className="flex items-center justify-center rounded-lg h-8 w-8 bg-primary/10 flex-shrink-0 mt-0.5">
        <Activity className="h-4 w-4 text-primary-text" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span
            className={`text-caption font-semibold uppercase rounded px-1.5 py-0.5 ${classColor(track.className)}`}
          >
            {track.className}
          </span>
          <span className="text-caption font-mono text-foreground-subtle">#{track.trackId}</span>
          <span className="text-caption rounded bg-surface-hover px-1.5 py-0.5 text-foreground-subtle">
            {track.state}
          </span>
        </div>
        <div className="flex items-center gap-3 mt-1.5 text-caption text-foreground-subtle">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3 w-3" />
            {formatDuration(track.firstSeen)}
          </span>
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-3 w-3" />
            {t('device.tracksTab.points', { count: track.positions.length })}
          </span>
          <span>{formatDistance(track.totalDistance)}</span>
        </div>
        {track.zonesVisited.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1.5">
            {track.zonesVisited.map((zone) => (
              <span
                key={zone}
                className="text-caption rounded bg-surface-hover px-1.5 py-0.5 text-foreground-subtle"
              >
                {zone}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function PositionCell({ children }: { readonly children: ReactNode }) {
  return <span className="font-mono text-caption text-foreground-subtle">{children}</span>
}

function useLabelDiscard(deviceId: number, trackId: string) {
  const system = useSystem()
  const dev = useDeviceProxy(system.trpcClient, deviceId)
  const queryClient = useQueryClient()
  return useMutation({
    // save-discard: one-shot verdict on one record (the retrain label), not a settings edit
    mutationFn: async (label: DiscardLabel | null) => {
      const analytics = dev?.pipelineAnalytics
      if (analytics === undefined) throw new Error('the pipeline-analytics proxy is not ready')
      return analytics.labelDiscardedTrack({ trackId, label })
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ['device', deviceId, 'pipelineAnalytics.listDiscardedTracks'],
      }),
  })
}

function DiscardedTrackDetail({
  model,
  deviceId,
  canLabel,
}: {
  readonly model: Extract<HistoricalRowModel, { kind: 'discarded' }>
  readonly deviceId: number
  readonly canLabel: boolean
}) {
  const { t } = useTranslation()
  const { discard } = model.track
  const label = useLabelDiscard(deviceId, model.track.trackId)
  return (
    <div className="space-y-2">
      <DiscardScoreLine discard={discard} />
      <DiscardLabelActions
        discard={discard}
        canLabel={canLabel}
        busy={label.isPending}
        onLabel={(next) => label.mutate(next)}
      />
      {label.isError && (
        <ErrorBox
          message={t('device.tracksTab.discarded.labelFailed', 'The label was not saved')}
        />
      )}
    </div>
  )
}

function HistoricalTrackRow({
  model,
  deviceId,
  canLabel,
}: {
  readonly model: HistoricalRowModel
  readonly deviceId: number
  readonly canLabel: boolean
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const track = model.track

  return (
    <div className={model.kind === 'discarded' ? 'opacity-80' : undefined}>
      <Button
        variant="unstyled"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-hover/50 transition-colors text-left"
      >
        <div className="flex-shrink-0 text-foreground-subtle">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
        </div>
        <span
          className={`text-caption font-semibold uppercase rounded px-1.5 py-0.5 ${classColor(track.className)}`}
        >
          {track.className}
        </span>
        <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-foreground-subtle">
          {model.kind === 'discarded' && <DiscardBadge discard={model.track.discard} />}
          <span>{formatTimestamp(track.firstSeen)}</span>
          <span className="opacity-50">—</span>
          <span>{formatTimestamp(track.lastSeen)}</span>
        </div>
        <div className="flex items-center gap-3 text-caption text-foreground-subtle flex-shrink-0">
          <span>{formatDistance(track.totalDistance)}</span>
          <span>{t('device.tracksTab.points', { count: track.positions.length })}</span>
        </div>
      </Button>

      {expanded && (
        <div className="space-y-3 px-4 pb-3 pl-11">
          {model.kind === 'discarded' && (
            <DiscardedTrackDetail model={model} deviceId={deviceId} canLabel={canLabel} />
          )}
          <TrackNotifications
            deviceId={deviceId}
            trackId={track.trackId}
            trackStartedAt={track.firstSeen}
          />
          {track.zonesVisited.length > 0 && (
            <div className="flex flex-wrap gap-1 mb-2">
              <span className="text-caption text-foreground-subtle mr-1">
                {t('device.tracksTab.zones', 'Zones:')}
              </span>
              {track.zonesVisited.map((zone) => (
                <span
                  key={zone}
                  className="text-caption rounded bg-surface-hover px-1.5 py-0.5 text-foreground-subtle"
                >
                  {zone}
                </span>
              ))}
            </div>
          )}
          <DataTable
            rows={track.positions}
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
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// TracksTab
// ---------------------------------------------------------------------------

export function TracksTab({
  deviceId,
  canLabel = false,
  initialShowUnconfirmed = false,
}: TracksTabProps) {
  const { t } = useTranslation()
  const [showUnconfirmed, setShowUnconfirmed] = useState(initialShowUnconfirmed)
  // pipeline-analytics is device-scoped — go through the proxy so the
  // call routes through the wrapper chain with deviceId injected.
  const system = useSystem()
  const dev = useDeviceProxy(system.trpcClient, deviceId)
  const { data: activeTracks, isError: activeErr } = useQuery({
    queryKey: ['device', deviceId, 'pipelineAnalytics.getActiveTracks'],
    queryFn: () => dev?.pipelineAnalytics?.getActiveTracks({}) ?? [],
    enabled: !!dev && !!deviceId,
    refetchInterval: 3_000,
    retry: false,
  })

  const {
    data: historicalTracks,
    isError: historicalErr,
    isPending: historicalPending,
  } = useQuery({
    queryKey: ['device', deviceId, 'pipelineAnalytics.listTracks', 20],
    queryFn: () => dev?.pipelineAnalytics?.listTracks({ limit: HISTORICAL_LIMIT }) ?? [],
    enabled: !!dev && !!deviceId,
    retry: false,
  })

  // Filter off still lists the discards that notified; on lists every kept one.
  const {
    data: discardedTracks,
    isError: discardedErr,
    isPending: discardedPending,
  } = useQuery({
    queryKey: ['device', deviceId, 'pipelineAnalytics.listDiscardedTracks', showUnconfirmed],
    queryFn: () =>
      dev?.pipelineAnalytics?.listDiscardedTracks(discardedQuery(showUnconfirmed)) ?? [],
    enabled: !!dev && !!deviceId,
    retry: false,
  })

  // Not yet answered is not empty (D315): the list says "no tracks" only once both reads answered.
  const listPending = historicalPending || discardedPending
  const rows = mergeHistoricalRows(historicalTracks ?? [], discardedTracks ?? [])

  return (
    <div className="space-y-4">
      {/* Hint — tuning knobs moved to device settings aggregator */}
      <div className="rounded border border-border/60 bg-surface-muted px-3 py-2 text-caption text-foreground-subtle">
        <Trans
          i18nKey="device.tracksTab.trackingHint"
          components={{
            b: <span className="font-medium text-foreground" />,
            code: <code className="px-1 py-0.5 rounded bg-surface text-foreground" />,
          }}
        />
      </div>

      {/* Active tracks */}
      <div className="rounded-lg border border-border bg-surface overflow-hidden">
        <div className="border-b border-border px-4 py-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 text-foreground-subtle" />
            <h2 className="text-xs font-semibold text-foreground uppercase tracking-wider">
              {t('device.tracksTab.activeTracks', 'Active tracks')}
            </h2>
          </div>
          {!activeErr && activeTracks && activeTracks.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-caption text-primary-text font-medium">
              {t('device.tracksTab.liveCount', { count: activeTracks.length })}
            </span>
          )}
        </div>
        {activeErr ? (
          <BackendPendingState
            label={t(
              'device.tracksTab.pipelineanalyticsGetactivetracks',
              'pipelineAnalytics.getActiveTracks',
            )}
          />
        ) : !activeTracks || activeTracks.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-foreground-subtle">
            <Footprints className="h-8 w-8 mb-3 opacity-30" />
            <p className="text-sm">{t('device.tracksTab.noActiveTracks', 'No active tracks')}</p>
            <p className="text-xs mt-1 opacity-70">
              {t(
                'device.tracksTab.tracksAppearWhenObjectsAre',
                'Tracks appear when objects are currently moving',
              )}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {activeTracks.map((t) => (
              <ActiveTrackCard key={t.trackId} track={t} />
            ))}
          </div>
        )}
      </div>

      {/* Historical tracks */}
      <div className="rounded-lg border border-border bg-surface overflow-hidden">
        <div className="border-b border-border px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-3.5 w-3.5 text-foreground-subtle" />
            <h2 className="text-xs font-semibold text-foreground uppercase tracking-wider">
              {t('device.tracksTab.historicalTracks', 'Historical tracks')}
            </h2>
          </div>
          <div className="flex items-center gap-3">
            <Switch
              checked={showUnconfirmed}
              onCheckedChange={setShowUnconfirmed}
              label={t('device.tracksTab.discarded.toggle', 'Show unconfirmed')}
            />
            {listPending && !historicalErr ? (
              <Skeleton className="h-4 w-12" />
            ) : (
              !historicalErr &&
              rows.length > 0 && (
                <span className="text-caption text-foreground-subtle">
                  {t('device.tracksTab.trackCount', { count: rows.length })}
                </span>
              )
            )}
          </div>
        </div>
        {discardedErr && (
          <div className="border-b border-border px-4 py-2">
            <ErrorBox
              message={t(
                'device.tracksTab.discarded.failed',
                'Unconfirmed tracks could not be read',
              )}
            />
          </div>
        )}
        {historicalErr ? (
          <BackendPendingState
            label={t(
              'device.tracksTab.pipelineanalyticsListtracks',
              'pipelineAnalytics.listTracks',
            )}
          />
        ) : listPending ? (
          <div className="space-y-2 px-4 py-3" aria-busy="true">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
          </div>
        ) : rows.length === 0 && discardedErr ? null : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-foreground-subtle">
            <MapPin className="h-8 w-8 mb-3 opacity-30" />
            <p className="text-sm">
              {t('device.tracksTab.noCompletedTracksYet', 'No completed tracks yet')}
            </p>
            <p className="text-xs mt-1 opacity-70">
              {t(
                'device.tracksTab.tracksAreArchivedWhenTheir',
                'Tracks are archived when their TTL expires',
              )}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {rows.map((row) => (
              <HistoricalTrackRow
                key={`${row.kind}:${row.track.trackId}`}
                model={row}
                deviceId={deviceId}
                canLabel={canLabel}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
