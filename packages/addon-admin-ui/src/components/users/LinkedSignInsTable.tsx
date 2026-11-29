/**
 * The caller's linked sign-in accounts as a `DataTable`: one column per fact
 * (provider, account, linked on, availability), sortable, with row selection
 * and a bulk Unlink. Unlinking runs the per-link call once per selected row,
 * after a confirmation that names the count; a link whose provider is gone
 * stays listed and selectable (it can still be removed).
 *
 * No last-method guard: every Dominevo user is created with a local password
 * (`createUser` requires one), so unlinking sign-in accounts can never leave a
 * user with zero ways in; the server likewise does not refuse it.
 */
import { Button, DataTable, TABLE_SCROLL_MAX_H, useConfirm } from '@dominevo/ui-library'
import { Loader2, Unlink, X } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface LinkedSignInRow {
  readonly provider: string
  readonly subject: string
  readonly providerLabel: string | null
  readonly label?: string | null | undefined
  readonly linkedAt: number
  readonly available: boolean
}

export interface LinkedSignInsTableProps {
  readonly links: readonly LinkedSignInRow[]
  /** Unlink ONE link; rejects when the hub refuses. */
  readonly unlinkOne: (link: LinkedSignInRow) => Promise<unknown>
  readonly onError: (message: string | null) => void
  /** Runs once after a whole unlink pass (refresh the list). */
  readonly onDone: () => void
  readonly busy: boolean
}

const MAX_FAILURES_SHOWN = 3

export const linkKey = (l: Pick<LinkedSignInRow, 'provider' | 'subject'>): string =>
  `${l.provider}|${l.subject}`

const providerName = (l: LinkedSignInRow): string => l.providerLabel ?? l.provider

export function LinkedSignInsTable({
  links,
  unlinkOne,
  onError,
  onDone,
  busy,
}: LinkedSignInsTableProps): ReactNode {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [running, setRunning] = useState(false)
  const targets = useMemo(() => links.filter((l) => selected.has(linkKey(l))), [links, selected])

  const unlink = async (batch: readonly LinkedSignInRow[]): Promise<void> => {
    const single = batch.length === 1 ? batch[0] : undefined
    const ok = await confirm({
      title:
        single === undefined
          ? t('users.linkedSignIns.unlinkManyTitle', {
              count: batch.length,
              defaultValue: 'Unlink {{count}} sign-in accounts',
            })
          : t('users.linkedSignInsSection.unlinkSignInAccount', 'Unlink sign-in account'),
      message:
        single === undefined
          ? t('users.linkedSignIns.unlinkManyMessage', {
              count: batch.length,
              defaultValue:
                'Stop signing in with these {{count}} accounts? You can link them again later.',
            })
          : t(
              'users.linkedSignInsSection.stopSigningInWithThis',
              'Stop signing in with this {{label}} account?',
              { label: providerName(single) },
            ),
      confirmLabel: t('users.linkedSignInsSection.unlink', 'Unlink'),
      variant: 'danger',
    })
    if (!ok) return
    onError(null)
    setRunning(true)
    const failures: string[] = []
    for (const link of batch) {
      try {
        await unlinkOne(link)
      } catch (err: unknown) {
        failures.push(`${providerName(link)}: ${err instanceof Error ? err.message : 'failed'}`)
      }
    }
    setRunning(false)
    setSelected(new Set())
    onDone()
    if (failures.length > 0) {
      const more =
        failures.length > MAX_FAILURES_SHOWN ? ` (+${failures.length - MAX_FAILURES_SHOWN})` : ''
      onError(`${failures.slice(0, MAX_FAILURES_SHOWN).join('; ')}${more}`)
    }
  }

  const disabled = busy || running
  return (
    <div className="space-y-3">
      {targets.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" data-testid="linked-bulk-bar">
          <span className="text-[11px] tabular-nums text-foreground" aria-live="polite">
            {t('users.linkedSignIns.selected', {
              count: targets.length,
              defaultValue: '{{count}} selected',
            })}
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
            <X className="h-3 w-3" aria-hidden />
            {t('access.credentialTable.clearSelection', 'Clear selection')}
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={disabled}
            onClick={() => void unlink(targets)}
          >
            {running ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
            ) : (
              <Unlink className="h-3 w-3" aria-hidden />
            )}
            {t('users.linkedSignIns.unlinkSelected', {
              count: targets.length,
              defaultValue: 'Unlink {{count}} selected',
            })}
          </Button>
        </div>
      )}
      <DataTable<LinkedSignInRow>
        rows={links}
        rowKey={linkKey}
        maxBodyHeight={TABLE_SCROLL_MAX_H}
        defaultSort={{ columnKey: 'linkedAt', dir: 'desc' }}
        emptyMessage={t('users.linkedSignIns.empty', 'No linked sign-in accounts.')}
        selection={{
          selected,
          onChange: setSelected,
          rowLabel: (l) => `${providerName(l)} ${l.label ?? l.subject}`,
          pageLabel: t('users.linkedSignIns.pageLabel', 'sign-in accounts'),
        }}
        columns={[
          {
            mobile: 'primary',
            key: 'provider',
            header: t('users.linkedSignIns.colProvider', 'Provider'),
            sortValue: (l) => providerName(l).toLowerCase(),
            render: (l) => <span className="font-medium text-foreground">{providerName(l)}</span>,
          },
          {
            mobile: 'detail',
            key: 'account',
            header: t('users.linkedSignIns.colAccount', 'Account'),
            sortValue: (l) => (l.label ?? l.subject).toLowerCase(),
            render: (l) => <span className="text-foreground-subtle">{l.label ?? l.subject}</span>,
          },
          {
            mobile: 'detail',
            key: 'status',
            header: t('users.linkedSignIns.colStatus', 'Status'),
            sortValue: (l) => (l.available ? 0 : 1),
            render: (l) => (
              <span className={l.available ? 'text-success' : 'text-foreground-subtle'}>
                {l.available
                  ? t('users.linkedSignIns.available', 'Available')
                  : t('users.linkedSignInsSection.providerUnavailable', 'provider unavailable')}
              </span>
            ),
          },
          {
            mobile: 'hidden',
            key: 'linkedAt',
            header: t('users.linkedSignIns.colLinkedOn', 'Linked on'),
            sortValue: (l) => l.linkedAt,
            render: (l) => (
              <span className="text-foreground-subtle">
                {new Date(l.linkedAt).toLocaleDateString()}
              </span>
            ),
          },
          {
            mobile: 'keep',
            key: 'actions',
            header: '',
            align: 'right',
            notSortableReason: t('users.linkedSignIns.actionsNoSort', 'Actions'),
            render: (l) => (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => void unlink([l])}
                className="text-danger hover:bg-danger/10"
              >
                <Unlink className="h-3 w-3" aria-hidden />
                {t('users.linkedSignInsSection.unlink', 'Unlink')}
              </Button>
            ),
          },
        ]}
      />
    </div>
  )
}
