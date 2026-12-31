import type { DiscardedTrack, DiscardLabel, DiscardRetrainPicture } from '@dominevo/types'
import { DEFAULT_LOCALE, eventKindLabel, isLocale } from '@dominevo/types'
import { ErrorBox, MediaCard, useSystem } from '@dominevo/ui-library'
import { useMutation } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { Device } from '../../hooks/useDevice'
import {
  DiscardBadge,
  DiscardLabelActions,
  DiscardScoreLine,
} from '../device/tabs/DiscardedTrackParts'
import { CameraName } from './camera-name'
import { DiscardPicture } from './DiscardPicture'
import { formatDecidedAt } from './format'

/** What the hub answered to a label on this card. */
export interface SavedLabel {
  readonly label: DiscardLabel | undefined
  readonly retrainPicture: DiscardRetrainPicture
}

interface DiscardQueueCardProps {
  readonly track: DiscardedTrack
  readonly saved: SavedLabel | undefined
  /** Shown when the queue spans every camera. */
  readonly devices: readonly Device[] | null
  readonly onSaved: (saved: SavedLabel) => void
  /** The hub had no record to label. */
  readonly onGone: () => void
}

/** Only the outcomes the operator would not expect are worth a line. */
const PICTURE_NOTE: Partial<Record<DiscardRetrainPicture, string>> = {
  unavailable: 'pipeline.discarded.retrainUnavailable',
  'kept-by-hand': 'pipeline.discarded.retrainKeptByHand',
}

export function DiscardQueueCard({
  track,
  saved,
  devices,
  onSaved,
  onGone,
}: DiscardQueueCardProps) {
  const { t, i18n } = useTranslation()
  const system = useSystem()
  const language = i18n.language.split('-')[0]
  const className = eventKindLabel(track.className, isLocale(language) ? language : DEFAULT_LOCALE)
  const discard = saved ? { ...track.discard, label: saved.label } : track.discard
  const write = useMutation({
    // save-discard: one-shot verdict on one record (the retrain label), not a settings edit
    mutationFn: (label: DiscardLabel | null) =>
      system.trpcClient.pipelineAnalytics.labelDiscardedTrack.mutate({
        deviceId: track.deviceId,
        trackId: track.trackId,
        label,
      }),
    onSuccess: (result) => {
      if (result) {
        onSaved({ label: result.discard.label, retrainPicture: result.retrainPicture })
      } else {
        onGone()
      }
    },
  })
  // "Scored below the bar, once" is what the score line already says; the badge is for the rest.
  const saysMore =
    track.discard.reason !== 'scored-below-threshold' || track.discard.collapsedCount > 1
  const note = saved ? PICTURE_NOTE[saved.retrainPicture] : undefined

  return (
    <MediaCard className="aspect-auto" testId="discard-card">
      <DiscardPicture track={track} alt={className} />
      <div className="space-y-2 p-3">
        <div>
          {devices && (
            <p className="text-caption text-foreground-muted">
              <CameraName deviceId={track.deviceId} devices={devices} />
            </p>
          )}
          <div className="flex flex-wrap items-baseline gap-x-1.5">
            <span className="text-sm font-semibold text-foreground">{className}</span>
            <DiscardScoreLine discard={track.discard} compact />
          </div>
          <p className="text-caption text-foreground-subtle">
            {formatDecidedAt(t, track.discard.decidedAt, Date.now())}
          </p>
        </div>
        {saysMore && <DiscardBadge discard={track.discard} />}
        <DiscardLabelActions
          compact
          discard={discard}
          canLabel
          busy={write.isPending}
          onLabel={(label) => write.mutate(label)}
        />
        {write.isError && <ErrorBox message={t('device.tracksTab.discarded.labelFailed')} />}
        {write.data === null && <ErrorBox message={t('pipeline.discarded.trackGone')} />}
        {note !== undefined && <p className="text-caption text-warning">{t(note)}</p>}
      </div>
    </MediaCard>
  )
}
