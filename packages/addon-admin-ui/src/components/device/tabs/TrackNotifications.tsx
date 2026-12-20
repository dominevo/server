import type { TrackNotification, TrackNotificationsResult } from '@dominevo/types'
import {
  ErrorBox,
  formatLocaleDateTime,
  Skeleton,
  useDeviceProxy,
  useSystem,
} from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { Bell, ImageOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'

/**
 * The notifications a track (or a discarded track) raised, one item per rule. Derived server-side
 * from the notification centre by track id; an unanswered read, an unavailable centre and "nothing
 * was sent" are three different things and render differently (D315).
 */

export interface TrackNotificationsViewProps {
  readonly isLoading: boolean
  readonly isError: boolean
  readonly result: TrackNotificationsResult | undefined
  /** When the track began (epoch ms), to tell "nothing sent" from "history no longer held". */
  readonly trackStartedAt: number
}

function NotificationItem({ item }: { readonly item: TrackNotification }) {
  const { t } = useTranslation()
  return (
    <li className="flex gap-3 rounded border border-border bg-surface p-2">
      <div className="flex w-24 shrink-0 flex-col gap-1">
        {item.artifacts.map((artifact) =>
          artifact.state === 'available' && artifact.url !== null ? (
            <img
              key={artifact.artifactId}
              src={artifact.url}
              alt={t('device.tracksTab.notifications.imageAlt', 'Notification image')}
              className="w-full rounded border border-border object-cover"
            />
          ) : (
            <div
              key={artifact.artifactId}
              className="flex items-center gap-1 rounded border border-border-subtle bg-surface-hover/50 px-1.5 py-1 text-caption text-foreground-subtle"
            >
              <ImageOff className="h-3 w-3 shrink-0" />
              {artifact.state === 'expired'
                ? t('device.tracksTab.notifications.imageExpired', 'Image expired')
                : t('device.tracksTab.notifications.imageUnknown', 'Image could not be checked')}
            </div>
          ),
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-medium text-foreground">{item.ruleName}</p>
        <p className="text-caption text-foreground-subtle">
          {t('device.tracksTab.notifications.sentAt', {
            time: formatLocaleDateTime(item.sentAt),
          })}
        </p>
        {item.title !== undefined && (
          <p className="text-caption text-foreground-muted">{item.title}</p>
        )}
        <ul className="space-y-0.5">
          {item.targets.map((target) => (
            <li
              key={target.targetId}
              className={`text-caption ${target.status === 'dead' ? 'text-danger' : 'text-foreground-subtle'}`}
            >
              {target.status === 'dead'
                ? t('device.tracksTab.notifications.targetFailed', {
                    target: target.targetId,
                    error: target.error ?? '',
                  })
                : target.status === 'pending'
                  ? t('device.tracksTab.notifications.targetPending', { target: target.targetId })
                  : t('device.tracksTab.notifications.targetSent', { target: target.targetId })}
            </li>
          ))}
        </ul>
      </div>
    </li>
  )
}

export function TrackNotificationsView({
  isLoading,
  isError,
  result,
  trackStartedAt,
}: TrackNotificationsViewProps) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-caption text-foreground-subtle">
        <Bell className="h-3 w-3" />
        <span className="font-semibold uppercase tracking-wider">
          {t('device.tracksTab.notifications.title', 'Notifications')}
        </span>
      </div>
      {isLoading ? (
        <Skeleton className="h-10 w-full" />
      ) : isError || result === undefined ? (
        <ErrorBox
          message={t('device.tracksTab.notifications.failed', 'Could not read the notifications')}
        />
      ) : result.outcome === 'unavailable' ? (
        <ErrorBox
          message={t(
            'device.tracksTab.notifications.unavailable',
            'The notification centre did not answer: {{reason}}',
            { reason: result.reason },
          )}
        />
      ) : result.notifications.length === 0 ? (
        <p className="text-caption text-foreground-subtle">
          {result.truncated || (result.historyFrom !== null && trackStartedAt < result.historyFrom)
            ? t(
                'device.tracksTab.notifications.notHeld',
                'Notification history is no longer held for this track',
              )
            : t('device.tracksTab.notifications.none', 'No notification was sent for this track')}
        </p>
      ) : (
        <>
          {result.truncated && (
            <p className="text-caption text-warning">
              {t(
                'device.tracksTab.notifications.incomplete',
                'This list may be incomplete: older history was not read',
              )}
            </p>
          )}
          <ul className="space-y-1.5">
            {result.notifications.map((item) => (
              <NotificationItem key={`${item.ruleId}:${item.sourceTrackId}`} item={item} />
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

export function TrackNotifications({
  deviceId,
  trackId,
  trackStartedAt,
}: {
  readonly deviceId: number
  readonly trackId: string
  readonly trackStartedAt: number
}) {
  const system = useSystem()
  const dev = useDeviceProxy(system.trpcClient, deviceId)
  const { data, isLoading, isError } = useQuery({
    queryKey: ['device', deviceId, 'pipelineAnalytics.listTrackNotifications', trackId],
    queryFn: () => dev?.pipelineAnalytics?.listTrackNotifications({ trackId }),
    enabled: !!dev,
    retry: false,
  })
  return (
    <TrackNotificationsView
      isLoading={isLoading}
      isError={isError}
      result={data}
      trackStartedAt={trackStartedAt}
    />
  )
}
