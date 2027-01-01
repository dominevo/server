/** The pages of the dashboard being edited: choose one, name it, delete it, add another. */
import type { DashboardPage } from '@dominevo/types/client'
import { Button, cn, IconButton, KebabMenu } from '@dominevo/ui-library'
import { LayoutDashboard, Pencil, Plus, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface EditorPagesProps {
  readonly pages: readonly DashboardPage[]
  readonly currentId: string
  readonly onShow: (pageId: string) => void
  readonly onRename: (page: DashboardPage) => void
  /** Given while the header has no room for the title, which is where a dashboard is named. */
  readonly onRenameDashboard: (() => void) | undefined
  readonly onDelete: (page: DashboardPage) => void
  readonly onAdd: () => void
}

export function EditorPages(props: EditorPagesProps): ReactNode {
  const { pages, currentId, onShow, onRename, onRenameDashboard, onDelete, onAdd } = props
  const { t } = useTranslation()
  return (
    <nav
      aria-label={t('dashboards.pages')}
      className="flex min-w-0 items-center gap-1 overflow-x-auto scrollbar-none"
    >
      {pages.map((page) => {
        const current = page.id === currentId
        return (
          <div
            key={page.id}
            className={cn(
              'flex h-8 shrink-0 items-center rounded-lg text-sm transition-colors',
              current
                ? 'bg-surface-hover font-semibold text-foreground'
                : 'text-foreground-muted hover:text-foreground',
            )}
          >
            <Button
              type="button"
              variant="unstyled"
              aria-current={current ? 'page' : undefined}
              onClick={() => onShow(page.id)}
              className={cn(
                'h-full cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
                current ? 'pl-3.5 pr-1' : 'px-3.5',
              )}
            >
              {page.title}
            </Button>
            {current && (
              <KebabMenu
                dots="horizontal"
                title={t('dashboards.edit.pageMenu', { title: page.title })}
                triggerClassName="mr-0.5 p-1.5"
                items={[
                  {
                    id: 'rename',
                    label: onRenameDashboard
                      ? t('dashboards.edit.rename.page')
                      : t('dashboards.edit.nameIconBackground'),
                    icon: Pencil,
                    onClick: () => onRename(page),
                  },
                  ...(onRenameDashboard
                    ? [
                        {
                          id: 'rename-dashboard',
                          label: t('dashboards.edit.rename.dashboard'),
                          icon: LayoutDashboard,
                          onClick: onRenameDashboard,
                        },
                      ]
                    : []),
                  {
                    id: 'delete',
                    label: t('dashboards.edit.deletePage.menu'),
                    icon: Trash2,
                    danger: true,
                    separatorBefore: true,
                    // A dashboard has at least one.
                    disabled: pages.length === 1,
                    onClick: () => onDelete(page),
                  },
                ]}
              />
            )}
          </div>
        )
      })}
      <IconButton
        icon={Plus}
        size="md"
        variant="outline"
        aria-label={t('dashboards.edit.newPage')}
        onClick={onAdd}
        className="shrink-0 rounded-lg border-dashed border-border-strong text-foreground-muted"
      />
    </nav>
  )
}
