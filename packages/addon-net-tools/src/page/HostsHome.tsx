import type { NetHost, NetKnownHost } from '@dominevo/types'
import {
  Badge,
  Button,
  type DataColumn,
  DataTable,
  EmptyState,
  ErrorBox,
  KebabMenu,
  PageShell,
  Skeleton,
  useClusterNodes,
} from '@dominevo/ui-library'
import { Activity, KeyRound, Network, Plus, Radar, Settings, ShieldCheck } from 'lucide-react'
import { type JSX, useMemo } from 'react'
import { useT } from '../i18n/index.js'
import { offersLine, systemLabel } from './lib/systems'

export interface HostsHomeProps {
  /** `undefined` while the registry has not answered: unanswered is not empty. */
  readonly hosts: readonly NetHost[] | undefined
  readonly knownHosts: readonly NetKnownHost[] | undefined
  readonly error: string | null
  readonly onRetry: () => void
  readonly onOpenHost: (hostId: string) => void
  readonly onAddHost: () => void
  readonly onOpenVault: () => void
}

/** The hosts list: what each one is, where it is, what it offers and whether its key is confirmed. */
export function HostsHome({
  hosts,
  knownHosts,
  error,
  onRetry,
  onOpenHost,
  onAddHost,
  onOpenVault,
}: HostsHomeProps): JSX.Element {
  const { t } = useT()
  const { nodes } = useClusterNodes()

  const columns = useMemo<readonly DataColumn<NetHost>[]>(
    () => [
      {
        key: 'label',
        mobile: 'primary',
        header: t('host.name'),
        sortValue: (row) => row.label,
        render: (row) => (
          <span className="flex min-w-0 items-center gap-2">
            <Badge variant="default">{systemLabel(t, row.system)}</Badge>
            <span className="truncate font-medium text-foreground">{row.label}</span>
          </span>
        ),
      },
      {
        key: 'address',
        mobile: 'detail',
        header: t('host.address'),
        sortValue: (row) => row.address,
        render: (row) => <span className="font-mono text-xs">{row.address}</span>,
      },
      {
        key: 'offers',
        mobile: 'detail',
        header: t('home.offers'),
        notSortableReason: t('home.offersNotSortable'),
        render: (row) => (
          <span className="text-xs text-foreground-muted">
            {offersLine(row) || t('home.nothingSetUp')}
          </span>
        ),
      },
      {
        key: 'reach',
        mobile: 'hidden',
        header: t('host.reachedFrom'),
        sortValue: (row) => row.reachNodeId,
        render: (row) => nodes.find((node) => node.id === row.reachNodeId)?.name ?? row.reachNodeId,
      },
      {
        key: 'hostKey',
        mobile: 'keep',
        header: t('home.hostKey'),
        align: 'right',
        nowrap: true,
        notSortableReason: t('home.hostKeyNotSortable'),
        render: (row) => {
          if (knownHosts === undefined) return null
          const pinned = knownHosts.some(
            (known) => known.hostId === row.id && known.port === row.terminal.port,
          )
          return pinned ? (
            <Badge variant="success" icon={<ShieldCheck className="h-3 w-3" aria-hidden="true" />}>
              {t('home.keyConfirmed')}
            </Badge>
          ) : (
            <Badge variant="warning">{t('home.keyNotConfirmed')}</Badge>
          )
        },
      },
    ],
    [t, nodes, knownHosts],
  )

  return (
    <PageShell
      icon={Network}
      title={t('page.title')}
      subtitle={hosts === undefined ? t('page.subtitle') : t('home.count', { count: hosts.length })}
      actions={
        <div className="flex items-center gap-2">
          <Button variant="primary" size="sm" onClick={onAddHost}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('addHost.title')}
          </Button>
          <KebabMenu
            title={t('home.more')}
            items={[
              {
                id: 'activity',
                label: t('home.activity'),
                icon: Activity,
                description: t('home.later'),
                disabled: true,
                onClick: () => undefined,
              },
              { id: 'vault', label: t('vault.title'), icon: KeyRound, onClick: onOpenVault },
              {
                id: 'network-tools',
                label: t('home.networkTools'),
                icon: Radar,
                description: t('home.later'),
                disabled: true,
                onClick: () => undefined,
              },
              {
                id: 'settings',
                label: t('home.settings'),
                icon: Settings,
                description: t('home.later'),
                disabled: true,
                onClick: () => undefined,
              },
            ]}
          />
        </div>
      }
    >
      {error !== null ? (
        <ErrorBox message={error} onRetry={onRetry} />
      ) : hosts === undefined ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : hosts.length === 0 ? (
        <EmptyState
          icon={Network}
          title={t('home.emptyTitle')}
          description={t('home.emptyBody')}
          action={
            <Button variant="primary" onClick={onAddHost}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('addHost.title')}
            </Button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          rows={hosts}
          rowKey={(row) => row.id}
          onRowClick={(row) => onOpenHost(row.id)}
          defaultSort={{ columnKey: 'label', dir: 'asc' }}
        />
      )}
    </PageShell>
  )
}
