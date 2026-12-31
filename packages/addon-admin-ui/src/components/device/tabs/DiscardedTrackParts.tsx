import type { DiscardInfo, DiscardLabel } from '@dominevo/types'
import { Badge, Button, cn, formatLocaleFixed } from '@dominevo/ui-library'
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

/**
 * What the gate measured, or that it measured nothing (absent is not zero). `compact` is the
 * labelling card's short "0.38 of 0.40".
 */
export function DiscardScoreLine({
  discard,
  compact = false,
}: {
  readonly discard: DiscardInfo
  readonly compact?: boolean
}) {
  const { t } = useTranslation()
  const { bestScore, appliedMinConfidence } = discard
  if (compact && bestScore !== undefined) {
    return (
      <p className="text-caption text-foreground-subtle">
        {appliedMinConfidence !== undefined
          ? t('pipeline.discarded.scoreShort', {
              score: formatLocaleFixed(bestScore, 2),
              bar: formatLocaleFixed(appliedMinConfidence, 2),
            })
          : t('pipeline.discarded.scoreNoBar', { score: formatLocaleFixed(bestScore, 2) })}
      </p>
    )
  }
  return (
    <p className="text-caption text-foreground-subtle">
      {bestScore !== undefined && appliedMinConfidence !== undefined
        ? t('device.tracksTab.discarded.score', {
            score: bestScore.toFixed(2),
            bar: appliedMinConfidence.toFixed(2),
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
  /** The labelling card: two equal buttons, the chosen one tinted, no question above. */
  readonly compact?: boolean
}

// save-discard: a label is a one-shot verdict on one record, not a settings edit
export function DiscardLabelActions({
  discard,
  canLabel,
  busy,
  onLabel,
  compact = false,
}: DiscardLabelActionsProps) {
  const { t } = useTranslation()
  if (!canLabel) return null
  if (compact) {
    const chosen = (label: DiscardLabel, tint: string) =>
      cn('flex-1 whitespace-nowrap px-1.5', discard.label === label && tint)
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            aria-pressed={discard.label === 'was-real'}
            className={chosen('was-real', 'border-success bg-success/15 text-success')}
            disabled={busy}
            onClick={() => onLabel('was-real')}
          >
            {t('device.tracksTab.discarded.wasReal', 'It was real')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-pressed={discard.label === 'correct-discard'}
            className={chosen('correct-discard', 'border-danger bg-danger/15 text-danger')}
            disabled={busy}
            onClick={() => onLabel('correct-discard')}
          >
            {t('device.tracksTab.discarded.correctDiscard', 'Correct discard')}
          </Button>
        </div>
        {/* The row is always there, so a label never moves the cards below. */}
        <div className="flex min-h-6 justify-end">
          {discard.label !== undefined && (
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => onLabel(null)}>
              {t('device.tracksTab.discarded.clearLabel', 'Clear label')}
            </Button>
          )}
        </div>
      </div>
    )
  }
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
