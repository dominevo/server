/** The title, which opens the list, and the pages: beside it, or under it on a phone. */
import type { DashboardContent, DashboardPage } from '@dominevo/types/client'
import { Button, cn } from '@dominevo/ui-library'
import { ChevronDown, ChevronLeft, Pencil } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useIcon } from '../widgets/TileFrame'
import { type DashboardBase, dashboardPath } from './dashboard-path'

const RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary'

function PageIcon({ name }: { readonly name: string }): ReactNode {
  const Icon = useIcon(name)
  return <Icon className="size-4" aria-hidden />
}

export interface PageTabsProps {
  readonly base: DashboardBase
  readonly dashboardId: string
  readonly pages: readonly DashboardPage[]
  readonly currentId: string
  readonly narrow: boolean
}

/** Links, so a page has an address and opens in a new tab. */
export function PageTabs(props: PageTabsProps): ReactNode {
  const { base, dashboardId, pages, currentId, narrow } = props
  const { t } = useTranslation()
  return (
    <nav
      aria-label={t('dashboards.pages')}
      className="flex min-w-0 flex-1 gap-1 overflow-x-auto scrollbar-none"
    >
      {pages.map((page) => (
        <Link
          key={page.id}
          to={dashboardPath(base, dashboardId, page.id)}
          aria-current={page.id === currentId ? 'page' : undefined}
          className={cn(
            'flex h-8 shrink-0 items-center gap-2 rounded-lg px-3.5 text-sm transition-colors',
            RING,
            page.id === currentId
              ? 'bg-surface-hover font-semibold text-foreground'
              : 'text-foreground-muted hover:text-foreground',
          )}
        >
          {!narrow && page.icon !== undefined && <PageIcon name={page.icon} />}
          {page.title}
        </Link>
      ))}
    </nav>
  )
}

export interface DashboardHeaderProps {
  readonly titleRef: Ref<HTMLButtonElement>
  readonly content: DashboardContent
  readonly narrow: boolean
  /** The dashboard has the whole window: on a phone it needs its own way back. */
  readonly standalone: boolean
  readonly onShowList: () => void
  readonly tabs: ReactNode
  /** Absent for who may only look. */
  readonly onEdit: (() => void) | undefined
}

export function DashboardHeader(props: DashboardHeaderProps): ReactNode {
  const { titleRef, content, narrow, standalone, onShowList, tabs, onEdit } = props
  const { t } = useTranslation()
  const navigate = useNavigate()
  return (
    <header
      className={cn(
        'flex h-14.5 items-center gap-3 border-b border-border',
        narrow ? 'px-3.5' : 'px-5',
      )}
    >
      {narrow && standalone && (
        <Button
          type="button"
          variant="unstyled"
          aria-label={t('dashboards.back')}
          onClick={() => void navigate('/')}
          className={cn(
            'grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border border-border bg-surface text-foreground',
            RING,
          )}
        >
          <ChevronLeft className="size-4.5" aria-hidden />
        </Button>
      )}
      <Button
        ref={titleRef}
        type="button"
        variant="unstyled"
        aria-haspopup="dialog"
        title={t('dashboards.list.title')}
        onClick={onShowList}
        className={cn(
          'flex min-w-0 cursor-pointer items-center gap-2 rounded-lg text-foreground',
          !narrow && 'max-w-2/5 shrink-0',
          RING,
        )}
      >
        <h1 className="truncate text-lg font-bold">{content.title}</h1>
        <ChevronDown className="size-4 shrink-0 text-foreground-muted" aria-hidden />
      </Button>
      {!narrow && tabs}
      {onEdit && (
        <Button
          type="button"
          variant="unstyled"
          aria-label={t('dashboards.edit.open')}
          title={t('dashboards.edit.open')}
          onClick={onEdit}
          className={cn(
            'ml-auto grid size-10 shrink-0 cursor-pointer place-items-center rounded-xl border border-border bg-surface text-foreground transition-colors hover:bg-surface-hover',
            RING,
          )}
        >
          <Pencil className="size-4" aria-hidden />
        </Button>
      )}
    </header>
  )
}
