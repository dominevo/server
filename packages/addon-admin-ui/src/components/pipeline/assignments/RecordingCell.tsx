/**
 * A camera's recording state in the assignment tables: whether it is writing
 * now, its mode and what it holds on disk. Unknown reads "—", never "off".
 */
import { StatusBadge } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { formatBytes } from '../../../lib/format-size'
import { type RecordingFacts, recordingView } from './recording-status'

export function RecordingCell({
  recording,
}: {
  readonly recording: RecordingFacts | null | undefined
}) {
  const { t } = useTranslation()
  const view = recordingView(recording)
  if (view.kind === 'unknown') {
    return (
      <span className="text-xs text-foreground-subtle" data-testid="recording-cell-unknown">
        —
      </span>
    )
  }
  return (
    <div
      className="flex min-w-0 flex-col gap-0.5 text-xs"
      data-testid={`recording-cell-${view.kind}`}
    >
      <StatusBadge
        status={view.kind === 'active' ? 'running' : 'stopped'}
        label={
          view.kind === 'active'
            ? t('pipeline.recording.active', 'Recording')
            : t('pipeline.recording.inactive', 'Not recording')
        }
      />
      <span className="truncate text-foreground-subtle">
        {t(`pipeline.recording.mode.${view.mode}`, view.mode)}
        {' · '}
        {view.storageBytes === null ? '—' : formatBytes(view.storageBytes)}
      </span>
    </div>
  )
}
