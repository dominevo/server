/**
 * The activation history of one linked trigger, under its name in both
 * directions of the Customize table ("Triggered by" and "Controls"): the last
 * activation as one line, and a dialog with the recent ones. Read-only: the
 * runs come from the block's traces and nothing here writes.
 */
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Skeleton,
  useCoreBlocksGetTraces,
  type DataColumn,
} from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatRelativeTime } from '../../hero/format'
import { type Activation, activationsOf } from './trigger-history-model'

/** One query per row: a window refocus must not refetch every row, so a read stays fresh this long. */
const TRACES_STALE_MS = 30_000

/** While the dialog is open the runs are re-read this often, so a new activation appears without a reload. */
const OPEN_REFRESH_MS = 5_000

export interface TriggerHistoryProps {
  readonly blockId: string
  /** The source device of the row: the runs of the block's other sources are not its history. */
  readonly sourceDeviceId: number
}

function OutcomeBadge({ outcome }: { readonly outcome: Activation['outcome'] }): ReactNode {
  const { t } = useTranslation()
  return outcome === 'ok' ? (
    <Badge variant="success">{t('customize.triggerHistory.ok')}</Badge>
  ) : (
    <Badge variant="danger">{t('customize.triggerHistory.failed')}</Badge>
  )
}

function HistoryDialog({
  rows,
  onClose,
}: {
  readonly rows: readonly Activation[]
  readonly onClose: () => void
}): ReactNode {
  const { t } = useTranslation()
  const columns: readonly DataColumn<Activation>[] = [
    {
      key: 'at',
      mobile: 'primary',
      header: t('customize.triggerHistory.when'),
      render: (row) => formatRelativeTime(row.at),
      sortValue: (row) => row.at,
    },
    {
      key: 'event',
      mobile: 'detail',
      nowrap: false,
      header: t('customize.triggerHistory.event'),
      render: (row) => (
        <span className="break-words">{row.event ?? t('customize.triggerHistory.noEvent')}</span>
      ),
      sortValue: (row) => row.event,
    },
    {
      key: 'outcome',
      mobile: 'keep',
      header: t('customize.triggerHistory.outcome'),
      nowrap: false,
      render: (row) => (
        <span className="flex min-w-0 flex-col items-start gap-1">
          <OutcomeBadge outcome={row.outcome} />
          {row.message !== null && (
            <span
              className="line-clamp-2 break-words text-xs text-foreground-muted"
              title={row.message}
            >
              {row.message}
            </span>
          )}
        </span>
      ),
      sortValue: (row) => row.outcome,
    },
  ]
  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent
        width="lg"
        placement="sheet-on-mobile"
        scroll="body"
        aria-label={t('customize.triggerHistory.title')}
      >
        <DialogHeader>
          <DialogTitle>{t('customize.triggerHistory.title')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="p-2 sm:p-4">
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(row) => row.runId}
            emptyMessage={t('customize.triggerHistory.never')}
          />
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

export function TriggerHistory({ blockId, sourceDeviceId }: TriggerHistoryProps): ReactNode {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  // No block-run event exists on the bus, so the open dialog polls; a closed row stays on staleTime.
  const traces = useCoreBlocksGetTraces(
    { blockId },
    { retry: false, staleTime: TRACES_STALE_MS, refetchInterval: open ? OPEN_REFRESH_MS : false },
  )
  if (traces.data === undefined) {
    return traces.error === null || traces.error === undefined ? (
      <Skeleton className="h-3 w-24" />
    ) : (
      <span className="text-caption text-foreground-subtle">
        {t('customize.triggerHistory.unknown')}
      </span>
    )
  }
  const rows = activationsOf(traces.data.traces, sourceDeviceId)
  const last = rows[0]
  if (last === undefined) {
    return (
      <span className="text-caption text-foreground-subtle" data-testid="trigger-history-never">
        {t('customize.triggerHistory.never')}
      </span>
    )
  }
  return (
    <>
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5" data-testid="trigger-history">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="-ml-2"
          onClick={() => setOpen(true)}
          data-testid="trigger-history-open"
        >
          {t('customize.triggerHistory.last', { when: formatRelativeTime(last.at) })}
        </Button>
        <OutcomeBadge outcome={last.outcome} />
      </span>
      {open && <HistoryDialog rows={rows} onClose={() => setOpen(false)} />}
    </>
  )
}
