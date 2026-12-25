/** Every dashboard the person can open: from the bottom on a phone, a dialog on a wider page. */
import {
  AnchoredSheet,
  Button,
  cn,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  KebabMenu,
  Skeleton,
} from '@dominevo/ui-library'
import type { TFunction } from 'i18next'
import { Check, Copy, Plus, Trash2 } from 'lucide-react'
import type { ReactNode, RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { DashboardSummary } from '../data/port'
import { useDashboardList } from '../data/use-dashboards'
import { TONE_FILL, useIcon } from '../widgets/TileFrame'
import { ReadFailed } from './states'
import {
  type DashboardActions,
  useDashboardActions,
  withCopiesPlaced,
} from './use-dashboard-actions'

const DEFAULT_ICON = 'layout-dashboard'

/** Whose it is and what may be done with it; the hub does not send the names of the others. */
function subtitle(one: DashboardSummary, callerId: string, t: TFunction): string {
  const pages = t('dashboards.list.pages', { count: one.pages.length })
  if (one.ownerUserId === callerId) return `${t('dashboards.list.personal')} · ${pages}`
  if (one.access === 'owner') return `${t('dashboards.list.someoneElses')} · ${pages}`
  const access = one.access === 'edit' ? 'dashboards.list.canEdit' : 'dashboards.list.viewOnly'
  return `${t('dashboards.list.shared')} · ${t(access)}`
}

interface RowProps {
  readonly one: DashboardSummary
  readonly callerId: string
  readonly current: boolean
  readonly actions: DashboardActions
  readonly onOpen: (id: string) => void
}

function Row({ one, callerId, current, actions, onOpen }: RowProps): ReactNode {
  const { t } = useTranslation()
  const Icon = useIcon(one.icon ?? DEFAULT_ICON)
  const copied = actions.copies.has(one.id)
  return (
    <li
      data-new={copied ? '' : undefined}
      className={cn('flex items-center gap-1 border-b border-border', copied && 'bg-primary/10')}
    >
      <Button
        type="button"
        variant="unstyled"
        aria-current={current ? 'page' : undefined}
        onClick={() => onOpen(one.id)}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-lg',
            TONE_FILL[current ? 'primary' : 'muted'],
          )}
        >
          <Icon className="size-4.5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold leading-4.5 text-foreground">
            {one.title}
          </span>
          <span className="mt-0.5 block truncate text-xs leading-4 text-foreground-muted">
            {subtitle(one, callerId, t)}
          </span>
        </span>
        {current && <Check className="size-5 shrink-0 text-primary" aria-hidden />}
      </Button>
      <KebabMenu
        dots="horizontal"
        title={t('dashboards.list.actions', { title: one.title })}
        sheetTitle={one.title}
        triggerClassName="shrink-0 p-2.5"
        items={[
          {
            id: 'duplicate',
            label: t('dashboards.duplicate.menu'),
            icon: Copy,
            onClick: () => void actions.duplicate(one),
          },
          {
            id: 'delete',
            label: t('dashboards.delete.menu'),
            icon: Trash2,
            danger: true,
            separatorBefore: true,
            hidden: one.access !== 'owner',
            onClick: () => void actions.remove(one),
          },
        ]}
      />
    </li>
  )
}

export interface DashboardListProps {
  readonly callerId: string
  readonly currentId: string | undefined
  readonly onOpen: (id: string) => void
  readonly onNew: () => void
  /** The hub no longer has this one. */
  readonly onDeleted: (id: string) => void
}

export function DashboardList({
  callerId,
  currentId,
  onOpen,
  onNew,
  onDeleted,
}: DashboardListProps): ReactNode {
  const { t } = useTranslation()
  const list = useDashboardList(callerId)
  const actions = useDashboardActions(callerId, onDeleted)
  return (
    <div>
      {list.data?.length === 0 && (
        <p className="py-3 text-sm text-foreground-muted">{t('dashboards.empty.title')}</p>
      )}
      {list.data && (
        <ul>
          {withCopiesPlaced(list.data, actions.copies).map((one) => (
            <Row
              key={one.id}
              one={one}
              callerId={callerId}
              current={one.id === currentId}
              actions={actions}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
      {!list.data && list.isPending && <Skeleton className="h-14 w-full" />}
      {!list.data && list.isError && (
        <ReadFailed error={list.error} onRetry={() => void list.refetch()} />
      )}
      <Button
        type="button"
        variant="unstyled"
        onClick={onNew}
        className="mt-3 flex h-11.5 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl bg-surface-hover text-sm font-semibold text-foreground transition-colors hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <Plus className="size-4" aria-hidden />
        {t('dashboards.new.title')}
      </Button>
    </div>
  )
}

export interface DashboardListSheetProps extends DashboardListProps {
  /** The control that opened it: it gets the focus back. */
  readonly anchor: RefObject<HTMLElement | null>
  readonly narrow: boolean
  readonly onClose: () => void
}

export function DashboardListSheet(props: DashboardListSheetProps): ReactNode {
  const { anchor, narrow, onClose, ...list } = props
  const { t } = useTranslation()
  const title = t('dashboards.list.title')
  if (narrow) {
    return (
      <AnchoredSheet anchor={anchor} onClose={onClose} ariaLabel={title}>
        <h2 className="pb-2 text-lg font-bold text-foreground">{title}</h2>
        <DashboardList {...list} />
      </AnchoredSheet>
    )
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <DashboardList {...list} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
