import type { NodePlacementIssue } from '@dominevo/types'
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  formatLocaleDateTime,
  usePipelineOrchestratorGetNodePlacementHealth,
} from '@dominevo/ui-library'
import { type ReactElement, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isIssueExcluding, nodePlacementBadgeView } from './node-placement-model'

function issueTitle(issue: NodePlacementIssue, t: ReturnType<typeof useTranslation>['t']): string {
  return issue.kind === 'decode-failed'
    ? t('cluster.placement.decodeFailed', 'Video decoding failed')
    : t('cluster.placement.noDevice', 'No usable inference device')
}

function IssueDetail({ issue }: { readonly issue: NodePlacementIssue }): ReactElement {
  const { t } = useTranslation()
  const active = isIssueExcluding(issue, Date.now())
  const status = issue.couldNotExclude
    ? t('cluster.placement.stays', 'Cameras stay: no other node can take them')
    : active
      ? t('cluster.placement.excluded', 'Excluded from placement')
      : t('cluster.placement.retrying', 'Retrying: cameras may be placed again')
  return (
    <div
      className="space-y-1 rounded-md border border-border p-3"
      data-testid={`placement-${issue.kind}`}
    >
      <div className="text-sm font-medium text-foreground">{issueTitle(issue, t)}</div>
      <div className="text-xs text-foreground-muted">{status}</div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-foreground-muted">{t('cluster.placement.since', 'Since')}</dt>
        <dd className="text-foreground">{formatLocaleDateTime(issue.since)}</dd>
        {issue.until !== null && (
          <>
            <dt className="text-foreground-muted">{t('cluster.placement.until', 'Until')}</dt>
            <dd className="text-foreground">{formatLocaleDateTime(issue.until)}</dd>
          </>
        )}
        {issue.step !== null && (
          <>
            <dt className="text-foreground-muted">{t('cluster.placement.step', 'Attempt')}</dt>
            <dd className="text-foreground tabular-nums">{issue.step}</dd>
          </>
        )}
        <dt className="text-foreground-muted">{t('cluster.placement.moved', 'Cameras moved')}</dt>
        <dd className="text-foreground tabular-nums" data-testid="placement-moved">
          {issue.deviceIds.length === 0 ? '0' : issue.deviceIds.map((id) => `#${id}`).join(', ')}
        </dd>
      </dl>
    </div>
  )
}

/**
 * The placement health of one node (planning#1424): a badge when the orchestrator
 * has an open issue for it, detail in a dialog on click. A read that failed shows
 * a neutral "unknown" badge, never nothing.
 */
export function NodePlacementBadge({ nodeId }: { readonly nodeId: string }): ReactElement | null {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const query = usePipelineOrchestratorGetNodePlacementHealth(undefined, {
    refetchInterval: 15_000,
  })
  const view = nodePlacementBadgeView(
    { data: query.data, isError: query.isError, isLoading: query.isLoading },
    nodeId,
  )
  if (view.kind === 'hidden') return null
  const unknown = view.kind === 'unknown'
  const label = unknown
    ? t('cluster.placement.unknown', 'Placement unknown')
    : t('cluster.placement.badge', 'Placement issue')
  return (
    <>
      <Button
        variant="unstyled"
        className="shrink-0 rounded-full"
        onClick={() => setOpen(true)}
        aria-label={label}
        data-testid={`placement-badge-${nodeId}`}
      >
        <Badge variant={unknown ? 'neutral' : 'warning'}>{label}</Badge>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent width="md" placement="sheet-on-mobile" scroll="body">
          <DialogHeader>
            <DialogTitle>
              {t('cluster.placement.title', 'Placement of {{node}}', { node: nodeId })}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            {view.kind === 'issues' ? (
              <div className="space-y-2">
                {view.issues.map((issue) => (
                  <IssueDetail key={issue.kind} issue={issue} />
                ))}
              </div>
            ) : (
              <p className="text-sm text-foreground-muted" data-testid="placement-unknown-body">
                {t(
                  'cluster.placement.unknownBody',
                  'The orchestrator could not read the placement state of this node. It is not known to be healthy.',
                )}
              </p>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  )
}
