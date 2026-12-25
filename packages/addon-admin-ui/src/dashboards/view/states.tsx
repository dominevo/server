/** What the page shows while there is no dashboard to draw. A failed read never reads as "none". */
import { Button, EmptyState, ErrorBox, Skeleton } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'
import { LayoutDashboard, Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { callFailureOf } from '../data/call-failure'

export function LoadingPage(): ReactNode {
  const { t } = useTranslation()
  return (
    <div role="status" aria-label={t('dashboards.loading')} className="flex flex-col gap-4 p-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-24" />
      <Skeleton className="h-24" />
    </div>
  )
}

function readFailure(error: unknown, t: TFunction): string {
  const failure = callFailureOf(error)
  switch (failure.code) {
    case 'not-ready':
      return t('dashboards.notReady')
    case 'no-access':
      return t('dashboards.noAccess')
    case 'hub-error':
      return t('dashboards.hubError', { message: failure.message })
    case 'not-sent':
    case 'no-answer':
      return t('dashboards.readFailed')
  }
}

export interface ReadFailedProps {
  readonly error: unknown
  readonly onRetry: () => void
}

export function ReadFailed({ error, onRetry }: ReadFailedProps): ReactNode {
  const { t } = useTranslation()
  const waiting = callFailureOf(error).code === 'not-ready'
  return (
    <div className="p-4">
      <ErrorBox
        variant={waiting ? 'warning' : 'danger'}
        title={t(waiting ? 'dashboards.notReadyTitle' : 'dashboards.readFailedTitle')}
        message={readFailure(error, t)}
        onRetry={onRetry}
      />
    </div>
  )
}

export interface NewDashboardButtonProps {
  readonly onNew: () => void
}

export function NoDashboards({ onNew }: NewDashboardButtonProps): ReactNode {
  const { t } = useTranslation()
  return (
    <EmptyState
      icon={LayoutDashboard}
      title={t('dashboards.empty.title')}
      description={t('dashboards.empty.description')}
      action={
        <Button type="button" onClick={onNew}>
          <Plus className="size-4" aria-hidden />
          {t('dashboards.new.title')}
        </Button>
      }
    />
  )
}

export interface NotFoundProps {
  readonly onShowAll: () => void
}

/** Also what the hub answers for a dashboard of somebody else. */
export function DashboardNotFound({ onShowAll }: NotFoundProps): ReactNode {
  const { t } = useTranslation()
  return (
    <EmptyState
      icon={LayoutDashboard}
      title={t('dashboards.notFound.title')}
      description={t('dashboards.notFound.description')}
      action={
        <Button type="button" variant="outline" onClick={onShowAll}>
          {t('dashboards.notFound.showAll')}
        </Button>
      }
    />
  )
}
