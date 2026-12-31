import type { DiscardReportRow } from '@dominevo/types'
import {
  Button,
  type DataColumn,
  DataTable,
  SECTION_BODY,
  SectionCard,
  useIsPhone,
} from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import type { Device } from '../../hooks/useDevice'
import { CameraName } from './camera-name'
import { formatBar } from './format'
import { proposalWords } from './proposal-words'

interface DiscardReportTableProps {
  readonly rows: readonly DiscardReportRow[]
  readonly devices: readonly Device[]
  readonly canLabel: boolean
  readonly onOpen: (deviceId: number) => void
  /** `null` = every camera. */
  readonly onLabel: (deviceId: number | null) => void
}

function ProposalLine({ row }: { readonly row: DiscardReportRow }) {
  const { t } = useTranslation()
  const words = proposalWords(t, row.proposal)
  return (
    <span className="whitespace-normal">
      {words.headline !== null && <span className={words.headlineClass}>{words.headline} </span>}
      <span className="text-caption text-foreground-subtle">{words.detail}</span>
    </span>
  )
}

function RowAction({
  row,
  canLabel,
  onOpen,
  onLabel,
}: Pick<DiscardReportTableProps, 'canLabel' | 'onOpen' | 'onLabel'> & {
  readonly row: DiscardReportRow
}) {
  const { t } = useTranslation()
  if (row.proposal.kind === 'needs-labels' && canLabel) {
    return (
      <Button size="sm" variant="outline" onClick={() => onLabel(row.deviceId)}>
        {t('pipeline.discarded.label')}
      </Button>
    )
  }
  const applicable = row.proposal.kind === 'lower' && canLabel
  return (
    <Button
      size="sm"
      variant={applicable ? 'primary' : 'outline'}
      onClick={() => onOpen(row.deviceId)}
    >
      {applicable ? t('pipeline.discarded.seeApply') : t('pipeline.discarded.open')}
    </Button>
  )
}

export function DiscardReportTable({
  rows,
  devices,
  canLabel,
  onOpen,
  onLabel,
}: DiscardReportTableProps) {
  const { t } = useTranslation()
  const phone = useIsPhone()
  const count = (
    key: 'discarded' | 'labelled' | 'wasReal' | 'correctDiscard',
    className?: string,
  ): DataColumn<DiscardReportRow> => ({
    key,
    header: t(`pipeline.discarded.column.${key}`),
    align: 'right',
    mobile: 'hidden',
    sortValue: (row) => row[key],
    render: (row) => <span className={className}>{row[key]}</span>,
  })
  const barText = (row: DiscardReportRow) =>
    row.bar === null ? t('pipeline.discarded.notKnown') : formatBar(row.bar)

  const columns: readonly DataColumn<DiscardReportRow>[] = [
    {
      key: 'camera',
      header: t('pipeline.discarded.column.camera'),
      mobile: 'primary',
      nowrap: false,
      render: (row) => (
        <div className="space-y-0.5">
          <div className="font-semibold">
            <CameraName deviceId={row.deviceId} devices={devices} />
          </div>
          {/* A phone has no room for the columns: the same figures, under the name. */}
          {phone && (
            <>
              <p className="text-caption text-foreground-subtle">
                {(['discarded', 'labelled', 'wasReal', 'correctDiscard'] as const)
                  .map((key) => `${t(`pipeline.discarded.column.${key}`)} ${row[key]}`)
                  .concat(`${t('pipeline.discarded.column.bar')} ${barText(row)}`)
                  .join(' · ')}
              </p>
              <ProposalLine row={row} />
            </>
          )}
        </div>
      ),
    },
    count('discarded'),
    count('labelled'),
    count('wasReal', 'text-success'),
    count('correctDiscard'),
    {
      key: 'bar',
      header: t('pipeline.discarded.column.bar'),
      align: 'right',
      mobile: 'hidden',
      sortValue: (row) => row.bar,
      render: barText,
    },
    {
      key: 'proposal',
      header: t('pipeline.discarded.column.proposal'),
      mobile: 'hidden',
      nowrap: false,
      render: (row) => <ProposalLine row={row} />,
    },
    {
      key: 'action',
      header: '',
      align: 'right',
      mobile: 'keep',
      render: (row) => (
        <RowAction row={row} canLabel={canLabel} onOpen={onOpen} onLabel={onLabel} />
      ),
    },
  ]

  return (
    <SectionCard
      headingId="discard-report"
      title={t('pipeline.discarded.title')}
      actions={
        canLabel && (
          <Button size="sm" onClick={() => onLabel(null)}>
            {t('pipeline.discarded.labelNext')}
          </Button>
        )
      }
    >
      <div className={SECTION_BODY}>
        <p className="mb-2 text-caption text-foreground-subtle">
          {t('pipeline.discarded.subtitle')}
        </p>
        <DataTable columns={columns} rows={rows} rowKey={(row) => row.deviceId} />
      </div>
    </SectionCard>
  )
}
