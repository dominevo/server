import type { DiscardInfo, DiscardLabel } from '@dominevo/types'
import { Badge, Button } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'

/**
 * The two things a discarded track adds to the track row and detail (planning#1377): the
 * "Unconfirmed" badge that says why the gate retracted it, and the operator's verdict on that
 * decision, which feeds the retrain census.
 */

/** Reasons the badge has words for; any other code is shown as the server sent it. */
const KNOWN_REASONS: ReadonlySet<string> = new Set([
  'scored-below-threshold',
  'below-detector-floor',
  'no-detection',
  'incompatible-class',
  'no-crop',
])

function useReasonText(reason: string): string {
  const { t } = useTranslation()
  return KNOWN_REASONS.has(reason)
    ? t(`device.tracksTab.discarded.reason.${reason}`, reason)
    : reason
}

export function DiscardBadge({ discard }: { readonly discard: DiscardInfo }) {
  const { t } = useTranslation()
  const reason = useReasonText(discard.reason)
  return (
    <span className="inline-flex items-center gap-1">
      <Badge variant="warning" style="outline" dashed>
        {t('device.tracksTab.discarded.badge', 'Unconfirmed · {{reason}}', { reason })}
      </Badge>
      {discard.collapsedCount > 1 && (
        <span className="text-caption text-foreground-subtle">
          {t('device.tracksTab.discarded.collapsed', '×{{count}}', {
            count: discard.collapsedCount,
          })}
        </span>
      )}
    </span>
  )
}

/** What the gate measured, or that it measured nothing (absent is not zero). */
export function DiscardScoreLine({ discard }: { readonly discard: DiscardInfo }) {
  const { t } = useTranslation()
  const measured = discard.bestScore !== undefined && discard.appliedMinConfidence !== undefined
  return (
    <p className="text-caption text-foreground-subtle">
      {measured
        ? t('device.tracksTab.discarded.score', {
            score: (discard.bestScore ?? 0).toFixed(2),
            bar: (discard.appliedMinConfidence ?? 0).toFixed(2),
          })
        : t('device.tracksTab.discarded.scoreUnmeasured', 'No score was measured')}
    </p>
  )
}

export interface DiscardLabelActionsProps {
  readonly discard: DiscardInfo
  /** The caller holds the labelling permission; without it nothing is drawn. */
  readonly canLabel: boolean
  readonly busy: boolean
  /** `null` clears the label. */
  readonly onLabel: (label: DiscardLabel | null) => void
}

// save-discard: a label is a one-shot verdict on one record, not a settings edit
export function DiscardLabelActions({
  discard,
  canLabel,
  busy,
  onLabel,
}: DiscardLabelActionsProps) {
  const { t } = useTranslation()
  if (!canLabel) return null
  return (
    <div className="space-y-1.5">
      <p className="text-caption font-semibold uppercase tracking-wider text-foreground-subtle">
        {t('device.tracksTab.discarded.labelTitle', 'Was the gate right?')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="xs"
          variant={discard.label === 'was-real' ? 'primary' : 'outline'}
          disabled={busy}
          onClick={() => onLabel('was-real')}
        >
          {t('device.tracksTab.discarded.wasReal', 'It was real')}
        </Button>
        <Button
          size="xs"
          variant={discard.label === 'correct-discard' ? 'primary' : 'outline'}
          disabled={busy}
          onClick={() => onLabel('correct-discard')}
        >
          {t('device.tracksTab.discarded.correctDiscard', 'Correct discard')}
        </Button>
        {discard.label !== undefined && (
          <>
            <span className="text-caption text-foreground-subtle">
              {discard.label === 'was-real'
                ? t('device.tracksTab.discarded.labelledWasReal', 'Labelled: it was real')
                : t('device.tracksTab.discarded.labelledCorrect', 'Labelled: correct discard')}
            </span>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => onLabel(null)}>
              {t('device.tracksTab.discarded.clearLabel', 'Clear label')}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
