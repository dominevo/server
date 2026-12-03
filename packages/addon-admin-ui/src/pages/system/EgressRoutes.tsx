/**
 * Network → Egress routes: the outbound routes (a VPN tunnel, an upstream proxy, the node's own
 * line) other addons can ask for, with the state and leak verdict each node reports.
 *
 * A route whose node did not answer reads "unknown" — never failed, never absent. Add / edit open
 * `EgressRouteDialog`; delete is the table's confirmed destructive action; test and restart are
 * one-shot actions pinned to the route's node.
 */
import type { RouteState, RouteVerdict, RouteView } from '@dominevo/types'
import type { DataColumn, StatusBadgeStatus } from '@dominevo/ui-library'
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorBox,
  IconButton,
  SECTION_BODY,
  SectionCard,
  Skeleton,
  StatusBadge,
  TABLE_SCROLL_MAX_H,
  pushToast,
  useClusterNodes,
  useEgressRoutesDeleteRoute,
  useEgressRoutesListRoutes,
  useEgressRoutesRestartRoute,
  useEgressRoutesTestRoute,
} from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2, Pencil, Plus, RotateCcw, Route, Trash2, Zap } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { AdminPage } from '../../components/AdminPage'
import { EgressRouteDialog } from './EgressRouteDialog'
import {
  EMPTY_DRAFT,
  draftOf,
  exitIpOf,
  stateOf,
  verdictOf,
  type RouteDraft,
} from './egress-route-model'

interface Editing {
  readonly draft: RouteDraft
  readonly secretsSet: RouteView['secretsSet']
}

const STATE_BADGE: Readonly<Record<RouteState, StatusBadgeStatus>> = {
  ready: 'online',
  starting: 'idle',
  down: 'offline',
  failed: 'error',
  unknown: 'unknown',
}

const VERDICT_VARIANT: Readonly<Record<RouteVerdict, 'success' | 'danger' | 'info' | 'neutral'>> = {
  ok: 'success',
  leak: 'danger',
  home: 'info',
  unknown: 'neutral',
}

export function EgressRoutesPage(): ReactElement {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { nodes } = useClusterNodes()
  const routes = useEgressRoutesListRoutes({}, { refetchInterval: 15_000 })
  const [editing, setEditing] = useState<Editing | null>(null)

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: [['egressRoutes']] })
  }
  const reportTo =
    (title: string) =>
    (error: { readonly message: string }): void =>
      pushToast({ title, message: error.message, severity: 'critical' })
  const notRunningHere = (result: unknown): void => {
    if (result !== null) return
    pushToast({
      title: t('system.egressRoutes.notRunningTitle', 'Route not running'),
      message: t(
        'system.egressRoutes.notRunningHere',
        'The route is not running on that node, so there is nothing to act on.',
      ),
      severity: 'warning',
    })
  }
  const test = useEgressRoutesTestRoute({
    onSuccess: (result) => {
      notRunningHere(result)
      refresh()
    },
    onError: reportTo(t('system.egressRoutes.testFailed', 'The route test failed')),
  })
  const restart = useEgressRoutesRestartRoute({
    onSuccess: (result) => {
      notRunningHere(result)
      refresh()
    },
    onError: reportTo(t('system.egressRoutes.restartFailed', 'The route restart failed')),
  })
  const remove = useEgressRoutesDeleteRoute({ onSuccess: refresh })

  const nodeName = (nodeId: string): string => nodes?.find((n) => n.id === nodeId)?.name ?? nodeId

  const columns = useMemo((): readonly DataColumn<RouteView>[] => {
    const stateLabel = (state: RouteState): string => {
      switch (state) {
        case 'ready':
          return t('system.egressRoutes.stateReady', 'Ready')
        case 'starting':
          return t('system.egressRoutes.stateStarting', 'Connecting')
        case 'down':
          return t('system.egressRoutes.stateDown', 'Down')
        case 'failed':
          return t('system.egressRoutes.stateFailed', 'Failed')
        case 'unknown':
          return t('system.egressRoutes.stateUnknown', 'Unknown')
      }
    }
    const verdictLabel = (verdict: RouteVerdict): string => {
      switch (verdict) {
        case 'ok':
          return t('system.egressRoutes.verdictOk', 'No leak')
        case 'leak':
          return t('system.egressRoutes.verdictLeak', 'Leak')
        case 'home':
          return t('system.egressRoutes.verdictHome', 'Home line')
        case 'unknown':
          return t('system.egressRoutes.verdictUnknown', 'Unknown')
      }
    }
    const kindLabel = (route: RouteView): string => {
      switch (route.kind) {
        case 'direct':
          return t('system.egressRoutes.kindDirect', 'Direct (this node)')
        case 'home':
          return t('system.egressRoutes.kindHome', 'Home line')
        case 'proxy':
          return route.config.scheme === 'http'
            ? t('system.egressRoutes.kindHttpProxy', 'HTTP proxy')
            : t('system.egressRoutes.kindSocksProxy', 'SOCKS5 proxy')
        case 'vpn-wireguard':
          return t('system.egressRoutes.kindWireguard', 'WireGuard VPN')
      }
    }
    const busy = (route: RouteView, pending: boolean, id: string | undefined): boolean =>
      pending && id === route.id
    return [
      {
        mobile: 'primary',
        key: 'name',
        header: t('system.egressRoutes.name', 'Name'),
        sortValue: (r) => r.name.toLowerCase(),
        render: (r) => <span className="font-medium text-foreground">{r.name}</span>,
      },
      {
        mobile: 'detail',
        key: 'kind',
        header: t('system.egressRoutes.kind', 'Kind'),
        sortValue: (r) => kindLabel(r),
        render: (r) => <span className="text-xs text-foreground-muted">{kindLabel(r)}</span>,
      },
      {
        mobile: 'detail',
        key: 'node',
        header: t('system.egressRoutes.nodeColumn', 'Node'),
        sortValue: (r) => nodeName(r.nodeId).toLowerCase(),
        render: (r) => <span className="text-xs text-foreground-muted">{nodeName(r.nodeId)}</span>,
      },
      {
        mobile: 'keep',
        key: 'state',
        header: t('system.egressRoutes.state', 'State'),
        sortValue: (r) => stateOf(r),
        render: (r) => (
          <StatusBadge status={STATE_BADGE[stateOf(r)]} label={stateLabel(stateOf(r))} size="sm" />
        ),
      },
      {
        mobile: 'detail',
        key: 'verdict',
        header: t('system.egressRoutes.verdict', 'Leak check'),
        sortValue: (r) => verdictOf(r),
        render: (r) => (
          <Badge variant={VERDICT_VARIANT[verdictOf(r)]}>{verdictLabel(verdictOf(r))}</Badge>
        ),
      },
      {
        mobile: 'detail',
        key: 'exitIp',
        header: t('system.egressRoutes.exitIp', 'Exit IP'),
        sortValue: (r) => exitIpOf(r) ?? '',
        render: (r) => (
          <span className="font-mono text-xs text-foreground-muted">{exitIpOf(r) ?? '—'}</span>
        ),
      },
      {
        mobile: 'keep',
        key: 'actions',
        align: 'right',
        notSortableReason: t('system.egressRoutes.actionsNotSortable', 'Row actions'),
        render: (r, _i, table) => (
          <span className="flex justify-end gap-1">
            <IconButton
              aria-label={t('system.egressRoutes.test', 'Test route')}
              icon={busy(r, test.isPending, test.variables?.routeId) ? Loader2 : Zap}
              variant="ghost"
              size="sm"
              disabled={test.isPending}
              onClick={() => test.mutate({ routeId: r.id, nodeId: r.nodeId })}
            />
            <IconButton
              aria-label={t('system.egressRoutes.restart', 'Restart route')}
              icon={busy(r, restart.isPending, restart.variables?.routeId) ? Loader2 : RotateCcw}
              variant="ghost"
              size="sm"
              disabled={restart.isPending}
              onClick={() => restart.mutate({ routeId: r.id, nodeId: r.nodeId })}
            />
            <IconButton
              aria-label={t('common.edit', 'Edit')}
              icon={Pencil}
              variant="ghost"
              size="sm"
              onClick={() => setEditing({ draft: draftOf(r), secretsSet: r.secretsSet })}
            />
            <IconButton
              aria-label={t('common.delete', 'Delete')}
              icon={Trash2}
              variant="ghost"
              size="sm"
              onClick={() =>
                void table.destructive(r, {
                  title: t('system.egressRoutes.deleteTitle', 'Delete {{name}}?', {
                    name: r.name,
                  }),
                  message: t(
                    'system.egressRoutes.deleteMessage',
                    'The route and its stored secrets are removed. Addons that use it lose their connection.',
                  ),
                  confirmLabel: t('common.delete', 'Delete'),
                  run: async () => {
                    await remove.mutateAsync({ id: r.id })
                  },
                })
              }
            />
          </span>
        ),
      },
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, nodes, test.isPending, test.variables, restart.isPending, restart.variables, remove])

  const add = (): void => {
    setEditing({
      draft: { ...EMPTY_DRAFT, nodeId: nodes?.find((n) => n.isHub)?.id ?? '' },
      secretsSet: { privateKey: false, password: false },
    })
  }

  const body = (): ReactElement => {
    if (routes.isPending) return <Skeleton className="h-40 w-full" />
    if (routes.isError) {
      return (
        <ErrorBox
          message={
            routes.error.message ||
            t('system.egressRoutes.loadFailed', 'Could not load the egress routes.')
          }
        />
      )
    }
    if (routes.data.length === 0) {
      return (
        <EmptyState
          icon={Route}
          title={t('system.egressRoutes.emptyTitle', 'No egress routes yet')}
          description={t(
            'system.egressRoutes.emptyDescription',
            'Add a VPN, a proxy or the home line to let addons reach the internet through it.',
          )}
        />
      )
    }
    return (
      <DataTable
        columns={columns}
        rows={routes.data}
        rowKey={(r) => r.id}
        onRowActionError={(message, r) =>
          pushToast({
            title: t('system.egressRoutes.deleteFailed', 'Could not delete {{name}}', {
              name: r.name,
            }),
            message,
            severity: 'critical',
          })
        }
        maxBodyHeight={TABLE_SCROLL_MAX_H}
        defaultSort={{ columnKey: 'name', dir: 'asc' }}
      />
    )
  }

  return (
    <AdminPage embedded>
      <SectionCard
        headingId="network-egress-routes"
        title={t('system.egressRoutes.title', 'Egress routes')}
        icon={Route}
        actions={
          <Button size="sm" onClick={add}>
            <Plus className="h-3.5 w-3.5" />
            {t('system.egressRoutes.add', 'Add route')}
          </Button>
        }
      >
        <div className={SECTION_BODY}>
          <p className="mb-3 text-xs text-foreground-subtle">
            {t(
              'system.egressRoutes.intro',
              'Outbound routes an addon can use: a WireGuard VPN, an upstream proxy or the node’s own line. A route carries traffic only while it is ready and proven not to leak.',
            )}
          </p>
          {body()}
        </div>
      </SectionCard>
      {editing !== null && (
        <EgressRouteDialog
          draft={editing.draft}
          secretsSet={editing.secretsSet}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            refresh()
          }}
        />
      )}
    </AdminPage>
  )
}
