/**
 * The bands above the list that say something needs the operator: addons in
 * error, updates held back by a too-old server, an update that failed, a node
 * that is not reachable. Each shows only when it applies.
 */
import { type ReactElement, type ReactNode } from 'react'
import { AlertOctagon, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@dominevo/ui-library'

type Tone = 'danger' | 'warning' | 'success'

const TONE_CLASS: Record<Tone, string> = {
  danger: 'border-danger/30 bg-danger/5',
  warning: 'border-warning/30 bg-warning/5',
  success: 'border-success/30 bg-success/5',
}
const TONE_ICON: Record<Tone, string> = {
  danger: 'text-danger',
  warning: 'text-warning',
  success: 'text-success',
}

function Band({
  tone,
  testId,
  children,
  action,
}: {
  readonly tone: Tone
  readonly testId: string
  readonly children: ReactNode
  readonly action?: ReactNode
}): ReactElement {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'danger' ? AlertOctagon : AlertTriangle
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      data-testid={testId}
      className={`flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-caption ${TONE_CLASS[tone]}`}
    >
      <Icon className={`h-3.5 w-3.5 shrink-0 ${TONE_ICON[tone]}`} aria-hidden />
      <div className="min-w-0 flex-1 text-foreground">{children}</div>
      {action}
    </div>
  )
}

export interface AddonsAttentionBandsProps {
  readonly errorCount: number
  readonly onShowErrors: () => void
  /** Held updates and the newest server they wait for. */
  readonly blockedCount: number
  readonly requiredServer: string | null
  readonly onUpdateServer: () => void
  readonly updateErrors: ReadonlyMap<string, string>
  readonly onDismissError: (name: string) => void
  readonly nodeOffline: string | null
  readonly bulkRestarted: boolean
}

export function AddonsAttentionBands(props: AddonsAttentionBandsProps): ReactElement | null {
  const { t } = useTranslation()
  const failures = [...props.updateErrors.entries()]
  const nothing =
    props.errorCount === 0 &&
    props.blockedCount === 0 &&
    failures.length === 0 &&
    props.nodeOffline === null &&
    !props.bulkRestarted
  if (nothing) return null
  return (
    <div className="space-y-2" data-testid="addons-attention">
      {props.nodeOffline !== null && (
        <Band tone="warning" testId="addons-band-offline">
          {t(
            'addons.bands.nodeOffline',
            '{{name}} is not reachable. The list shows what was last known.',
            { name: props.nodeOffline },
          )}
        </Band>
      )}
      {props.errorCount > 0 && (
        <Band
          tone="danger"
          testId="addons-band-errors"
          action={
            <Button type="button" size="sm" variant="outline" onClick={props.onShowErrors}>
              {t('addons.bands.show', 'Show')}
            </Button>
          }
        >
          {t('addons.bands.errors', '{{count}} addons are in error', { count: props.errorCount })}
        </Band>
      )}
      {props.blockedCount > 0 && props.requiredServer !== null && (
        <Band
          tone="warning"
          testId="addons-band-server"
          action={
            <Button type="button" size="sm" variant="outline" onClick={props.onUpdateServer}>
              {t('clusterUpdate.updateServer', 'Update server')}
            </Button>
          }
        >
          {t('addons.bands.requiresServer', '{{count}} updates need server {{version}} or newer', {
            count: props.blockedCount,
            version: props.requiredServer,
          })}
        </Band>
      )}
      {failures.map(([name, message]) => (
        <Band
          key={name}
          tone="danger"
          testId={`addons-band-update-failed-${name}`}
          action={
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => props.onDismissError(name)}
            >
              {t('common.dismiss', 'Dismiss')}
            </Button>
          }
        >
          <span className="font-medium text-danger">
            {t('systemPage.addons.updateFailed', { name })}
          </span>{' '}
          <span className="break-words font-mono text-foreground-subtle">{message}</span>
        </Band>
      ))}
      {props.bulkRestarted && (
        <Band tone="success" testId="addons-band-bulk-restart">
          {t(
            'admin.system.addons.systemPackagesUpdatedHubRestarted',
            'System packages updated — hub restarted successfully.',
          )}
        </Band>
      )}
    </div>
  )
}
