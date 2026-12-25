/** What the hub works out of the settings as they stand, before anything is saved. */
import { Button, Skeleton } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AutoRead } from '../data/auto-widgets'

export interface PreviewBoxProps {
  readonly read: AutoRead
  /** `null` = not worked out. */
  readonly heading: string | null
  readonly onRetry?: () => void
  readonly children: ReactNode
}

const SAID: Readonly<Partial<Record<AutoRead['status'], string>>> = {
  failed: 'dashboards.auto.edit.previewFailed',
  'needs-update': 'dashboards.auto.hubNeedsUpdate',
}

export function PreviewBox({ read, heading, onRetry, children }: PreviewBoxProps): ReactNode {
  const { t } = useTranslation()
  const problem = SAID[read.status] ?? (heading === null ? 'dashboards.auto.notUnderstood' : null)
  return (
    <section
      aria-label={t('dashboards.auto.edit.preview')}
      className="rounded-xl border border-border bg-surface-hover/40 p-3"
    >
      {read.status === 'pending' ? (
        <Skeleton className="h-12 w-full" />
      ) : problem !== null ? (
        <p role="status" className="flex items-center gap-2 text-sm text-foreground-muted">
          {t(problem)}
          {read.status === 'failed' && onRetry && (
            <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
              {t('dashboards.retry')}
            </Button>
          )}
        </p>
      ) : (
        <>
          <p className="pb-1.5 text-xs font-medium text-foreground-muted">{heading}</p>
          {children}
        </>
      )}
      <p className="pt-2 text-xs text-foreground-muted">{t('dashboards.auto.edit.eachTheirOwn')}</p>
    </section>
  )
}
