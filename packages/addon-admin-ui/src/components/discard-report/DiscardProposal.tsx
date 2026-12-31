import type { DiscardReportRow } from '@dominevo/types'
import {
  Button,
  ErrorBox,
  findWriter,
  SECTION_BODY,
  SectionCard,
  useSystem,
} from '@dominevo/ui-library'
import { useMutation } from '@tanstack/react-query'
import { Trans, useTranslation } from 'react-i18next'
import type { Device } from '../../hooks/useDevice'
import { CameraName } from './camera-name'
import { DiscardDistributionChart } from './DiscardDistributionChart'
import { formatBar } from './format'
import { proposalWords } from './proposal-words'

const BAR_KEY = 'confirmationGateMinConfidence'

interface DiscardProposalProps {
  readonly row: DiscardReportRow
  readonly devices: readonly Device[]
  readonly rereading: boolean
  readonly onApplied: () => void
  readonly onLeave: () => void
  readonly onLabel: () => void
}

/** The one write of this page: nothing changes a bar without the press on Apply. */
function useApplyBar(deviceId: number, onApplied: () => void) {
  const system = useSystem()
  return useMutation({
    // save-discard: one-shot apply of the proposed bar, behind its own button
    mutationFn: async (value: number) => {
      // Who owns the field is what the device's own settings form says.
      const form = await system.trpcClient.deviceManager.getDeviceSettingsAggregate.query({
        deviceId,
      })
      const writer = findWriter(form, BAR_KEY)
      if (writer === null) throw new Error(`no provider owns ${BAR_KEY}`)
      await system.trpcClient.deviceManager.updateDeviceField.mutate({
        deviceId,
        writerCapName: writer.capName,
        writerAddonId: writer.addonId,
        key: BAR_KEY,
        value,
      })
      return value
    },
    onSuccess: onApplied,
  })
}

export function DiscardProposal({
  row,
  devices,
  rereading,
  onApplied,
  onLeave,
  onLabel,
}: DiscardProposalProps) {
  const { t } = useTranslation()
  const apply = useApplyBar(row.deviceId, onApplied)
  const { proposal, bar } = row
  const words = proposalWords(t, proposal)
  const lower = proposal.kind === 'lower' ? proposal : null
  const offered = lower !== null && lower.bar !== apply.data

  return (
    <SectionCard
      headingId="discard-proposal"
      title={t('pipeline.discarded.proposalTitle')}
      actions={
        <span className="text-caption text-foreground-subtle">
          {t('pipeline.discarded.labelledCount', { count: row.labelled })}
        </span>
      }
    >
      <div className={`${SECTION_BODY} space-y-3`}>
        <p className="text-sm font-semibold text-foreground">
          <CameraName deviceId={row.deviceId} devices={devices} />
        </p>
        <div className="grid gap-3 lg:grid-cols-2">
          <DiscardDistributionChart
            bins={row.distribution}
            bar={bar}
            proposed={lower?.bar ?? null}
          />
          <div className="space-y-2 rounded-lg border border-border p-4">
            {lower ? (
              <>
                <h3 className="text-sm font-semibold text-foreground">
                  {bar === null
                    ? t('pipeline.discarded.lowerTitleUnknown', { to: formatBar(lower.bar) })
                    : t('pipeline.discarded.lowerTitle', {
                        from: formatBar(bar),
                        to: formatBar(lower.bar),
                      })}
                </h3>
                <p className="text-sm text-foreground">
                  <Trans
                    i18nKey="pipeline.discarded.lowerSummary"
                    values={{
                      recovered: lower.realRecovered,
                      realTotal: lower.realTotal,
                      wrong: lower.wrongAdmitted,
                      wrongTotal: lower.wrongTotal,
                    }}
                    components={{
                      real: <b className="text-success" />,
                      wrong: <b className="text-warning" />,
                    }}
                  />
                </p>
                <p className="text-caption text-foreground-subtle">
                  {t('pipeline.discarded.lowerNote')}
                </p>
              </>
            ) : (
              <>
                {words.headline !== null && (
                  <h3 className={`text-sm ${words.headlineClass}`}>{words.headline}</h3>
                )}
                <p className="text-sm text-foreground-muted">{words.detail}</p>
                {proposal.kind === 'needs-labels' && (
                  <Button size="sm" variant="outline" onClick={onLabel}>
                    {t('pipeline.discarded.label')}
                  </Button>
                )}
              </>
            )}
            {apply.data !== undefined && (
              <p className="text-sm text-success" role="status">
                {t('pipeline.discarded.applied', { bar: formatBar(apply.data) })}
              </p>
            )}
            {apply.isError && <ErrorBox message={t('pipeline.discarded.applyFailed')} />}
            {offered && (
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  size="sm"
                  disabled={apply.isPending || rereading}
                  onClick={() => apply.mutate(lower.bar)}
                >
                  {t('pipeline.discarded.apply', { bar: formatBar(lower.bar) })}
                </Button>
                <Button size="sm" variant="outline" disabled={apply.isPending} onClick={onLeave}>
                  {bar === null
                    ? t('pipeline.discarded.leaveAsIs')
                    : t('pipeline.discarded.leave', { bar: formatBar(bar) })}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </SectionCard>
  )
}
