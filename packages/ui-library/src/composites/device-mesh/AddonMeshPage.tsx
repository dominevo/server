/**
 * The network page of an addon that owns its own radio network (a Matter fabric, a Zigbee2MQTT
 * server). It speaks one protocol, `meshPageActions` of `@dominevo/types`, so the addon page is a
 * three-line wrapper: header facts, KPI row, scan, permit join, map, node table, node dialog.
 * Nothing here blocks on a scan: it is started, then the snapshot is polled.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { MeshJoinEvent, MeshNode, MeshPageJoinRequest } from '@dominevo/types'
import { Map as MapIcon, Radar, UserPlus } from 'lucide-react'
import { useUiText } from '../../contexts/ui-text'
import { useIsPhone } from '../../hooks/use-is-mobile'
import { useUrlQueryParam } from '../../hooks/use-url-query'
import { formatLastSeen } from '../../lib/format-last-seen'
import { Button } from '../../primitives/button'
import { CollapsibleCard } from '../../primitives/collapsible-card'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../../primitives/dialog'
import { Input } from '../../primitives/input'
import { Select } from '../../primitives/select'
import { Skeleton } from '../../primitives/skeleton'
import { type DataColumn, DataTable, TABLE_SCROLL_MAX_H } from '../data-table'
import { DurationInput } from '../duration-input/DurationInput'
import { EmptyState } from '../empty-state'
import { ErrorBox } from '../error-box'
import { PageShell } from '../page-shell'
import { StatCard } from '../stat-card'
import { StatusBadge } from '../status-badge'
import {
  isRoutingRole,
  LQI_TONE_TEXT,
  lqiTone,
  meshStats,
  parentRouterOf,
} from './device-mesh-model'
import { useMeshNetworkTitle, useMeshRoleLabel, useMeshTransportLabel } from './mesh-labels'
import { MeshPageNodeDialog } from './MeshPageNodeDialog'
import {
  meshPageApi,
  useMeshSnapshot,
  type MeshPageApi,
  type MeshPageTrpc,
} from './mesh-page-client'
import { MeshTopologyMap } from './MeshTopologyMap'

const UNKNOWN = '—'
const DEFAULT_JOIN_S = 120

export interface AddonMeshPageProps {
  readonly trpc: MeshPageTrpc
  /** The addon whose custom actions answer (`matter-broker`, `provider-zigbee-z2m`). */
  readonly addonId: string
  /** Page title: the radio's own name, e.g. "Matter network". */
  readonly title: string
  /** What removing a node does here, when it is more than leaving the network; already translated. */
  readonly removeMessage?: string
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Whole seconds left until `closesAt` on the SERVER's clock; never negative. */
export function joinSecondsLeft(closesAt: number | null, nowMs: number): number | null {
  return closesAt === null ? null : Math.max(0, Math.ceil((closesAt - nowMs) / 1000))
}

export function AddonMeshPage({
  trpc,
  addonId,
  title,
  removeMessage,
}: AddonMeshPageProps): ReactNode {
  const t = useUiText()
  const api = useMemo(() => meshPageApi(trpc, addonId), [trpc, addonId])
  const [networks, setNetworks] = useState<
    readonly { id: string; name: string; connected: boolean }[] | undefined
  >(undefined)
  const [listError, setListError] = useState<string | null>(null)
  const [param, setParam] = useUrlQueryParam('network')

  useEffect(() => {
    let alive = true
    api.networks().then(
      (list) => {
        if (alive) setNetworks(list)
      },
      (err: unknown) => {
        if (alive) setListError(errorText(err))
      },
    )
    return () => {
      alive = false
    }
  }, [api])

  const selected =
    networks?.find((n) => n.id === param) ?? networks?.find((n) => n.connected) ?? networks?.[0]

  const body = (): ReactNode => {
    if (listError !== null) {
      return (
        <ErrorBox
          title={t('uiLibrary.deviceMesh.networkFailed', 'A mesh could not be read')}
          message={listError}
        />
      )
    }
    if (networks === undefined) return <Skeleton className="h-32 w-full" />
    if (selected === undefined) {
      return (
        <EmptyState
          title={t('uiLibrary.deviceMesh.noNetworks', 'No network yet')}
          description={t(
            'uiLibrary.deviceMesh.noNetworksHint',
            'Add an integration of this kind and its network appears here.',
          )}
        />
      )
    }
    return (
      <NetworkPanel
        api={api}
        networkId={selected.id}
        networkName={selected.name}
        {...(removeMessage === undefined ? {} : { removeMessage })}
      />
    )
  }

  return (
    <PageShell
      title={title}
      nav={
        networks !== undefined && networks.length > 1 ? (
          <Select
            value={selected?.id ?? ''}
            options={networks.map((n) => ({ value: n.id, label: n.name }))}
            onChange={(e) => setParam(e.target.value)}
            aria-label={t('uiLibrary.deviceMesh.pickNetwork', 'Network')}
          />
        ) : undefined
      }
    >
      {body()}
    </PageShell>
  )
}

interface NetworkPanelProps {
  readonly api: MeshPageApi
  readonly networkId: string
  readonly networkName: string
  readonly removeMessage?: string
}

function NetworkPanel({
  api,
  networkId,
  networkName,
  removeMessage,
}: NetworkPanelProps): ReactNode {
  const t = useUiText()
  const roleLabel = useMeshRoleLabel()
  const transportLabel = useMeshTransportLabel()
  const networkTitle = useMeshNetworkTitle()
  const isPhone = useIsPhone()
  const { snapshot, error, clockOffsetMs, reload } = useMeshSnapshot(api, networkId)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [mapOpen, setMapOpen] = useState(false)
  const [mapExpanded, setMapExpanded] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  if (error !== null && snapshot === undefined) {
    return (
      <ErrorBox
        title={t('uiLibrary.deviceMesh.networkFailed', 'A mesh could not be read')}
        message={error}
        onRetry={reload}
      />
    )
  }
  if (snapshot === undefined) return <Skeleton className="h-32 w-full" />

  const { topology, features, join, scan } = snapshot
  const stats = meshStats(topology)
  const info = topology.network
  const selectedNode = topology.nodes.find((n) => n.nodeKey === selectedKey) ?? null
  const transports = [...new Set(topology.nodes.map((n) => n.transport))]

  const startScan = (): void => {
    setActionError(null)
    api.scanStart(networkId).then(reload, (err: unknown) => setActionError(errorText(err)))
  }

  // A coordinator is the root of the network: it has no parent.
  const parentLabel = (n: MeshNode): string | null =>
    n.role === 'coordinator' ? null : (parentRouterOf(topology, n.nodeKey)?.label ?? null)

  const columns: readonly DataColumn<MeshNode>[] = [
    {
      key: 'node',
      mobile: 'primary',
      header: t('uiLibrary.deviceMesh.node', 'Node'),
      render: (n) => <span className="truncate">{n.label}</span>,
      sortValue: (n) => n.label,
    },
    {
      key: 'status',
      mobile: 'keep',
      header: t('uiLibrary.deviceMesh.status', 'Status'),
      render: (n) => (
        <StatusBadge
          status={n.online === null ? 'unknown' : n.online ? 'online' : 'offline'}
          size="sm"
        />
      ),
      sortValue: (n) => (n.online === null ? 1 : n.online ? 2 : 0),
    },
    {
      key: 'role',
      mobile: 'keep',
      header: t('uiLibrary.deviceMesh.role', 'Role'),
      render: (n) => roleLabel(n.role),
      sortValue: (n) => n.role,
    },
    {
      key: 'lqi',
      mobile: 'keep',
      header: 'LQI',
      align: 'right',
      render: (n) => (
        <span className={LQI_TONE_TEXT[lqiTone(n.lqi)]}>{n.lqi === null ? UNKNOWN : n.lqi}</span>
      ),
      sortValue: (n) => n.lqi,
    },
    {
      key: 'parent',
      mobile: 'detail',
      header: t('uiLibrary.deviceMesh.parent', 'Parent'),
      render: (n) => parentLabel(n) ?? UNKNOWN,
      sortValue: (n) => parentLabel(n),
    },
  ]

  const map = (
    <MeshTopologyMap topology={topology} selectedKey={selectedKey} onSelect={setSelectedKey} />
  )
  const facts = [
    info?.channel != null
      ? t('uiLibrary.deviceMesh.channel', 'Channel {{n}}', { n: info.channel })
      : null,
    info?.panId != null
      ? t('uiLibrary.deviceMesh.panId', 'PAN ID {{panId}}', { panId: info.panId })
      : null,
  ].filter((x): x is string => x !== null)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm font-medium text-foreground">
          {info?.name != null ? networkTitle(info, 0) : networkName}
        </span>
        <span className="text-xs text-foreground-muted">
          {facts.length > 0
            ? facts.join(' · ')
            : t('uiLibrary.deviceMesh.networkUnread', 'Network details not read yet')}
        </span>
      </div>

      <ScanBar
        running={scan.running}
        readAt={topology.readAt}
        result={scan.result}
        scanError={scan.error}
        actionError={actionError}
        onStart={startScan}
      />

      {features.supportsJoin && (
        <JoinPanel
          api={api}
          networkId={networkId}
          maxS={features.maxJoinDurationS}
          routers={
            features.supportsRouterJoin
              ? topology.nodes.flatMap((node) =>
                  node.deviceId !== null && isRoutingRole(node.role)
                    ? [{ value: String(node.deviceId), label: node.label }]
                    : [],
                )
              : null
          }
          takesInstallCode={features.credentialKinds.includes('install-code')}
          open={join.open}
          closesAt={join.closesAt}
          events={join.events ?? []}
          clockOffsetMs={clockOffsetMs}
          onChanged={reload}
        />
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatCard
          label={t('uiLibrary.deviceMesh.kpiNodes', 'Nodes')}
          value={stats.nodes}
          subtext={transports.map(transportLabel).join(', ')}
        />
        <StatCard
          label={t('uiLibrary.deviceMesh.kpiOnline', 'Online')}
          value={stats.online}
          valueClassName={stats.online === stats.nodes ? 'text-success' : 'text-warning'}
        />
        <StatCard label={t('uiLibrary.deviceMesh.kpiRouters', 'Routers')} value={stats.routers} />
        <StatCard
          label={t('uiLibrary.deviceMesh.kpiMedianLqi', 'Median LQI')}
          value={stats.medianLqi === null ? UNKNOWN : stats.medianLqi}
          valueClassName={LQI_TONE_TEXT[lqiTone(stats.medianLqi)]}
        />
      </div>

      {isPhone ? (
        <>
          <Button variant="outline" size="sm" onClick={() => setMapOpen(true)}>
            <MapIcon className="h-3.5 w-3.5" aria-hidden />
            {t('uiLibrary.deviceMesh.showMap', 'Show map')}
          </Button>
          <Dialog open={mapOpen} onOpenChange={setMapOpen}>
            <DialogContent width="full" placement="sheet-on-mobile">
              <DialogHeader>
                <DialogTitle>{t('uiLibrary.deviceMesh.mapLabel', 'Mesh topology map')}</DialogTitle>
              </DialogHeader>
              <DialogBody>
                <div className="h-[70vh]">{map}</div>
              </DialogBody>
            </DialogContent>
          </Dialog>
        </>
      ) : (
        <CollapsibleCard
          expanded={mapExpanded}
          onExpandedChange={setMapExpanded}
          header={
            <span className="text-xs font-medium text-foreground">
              {t('uiLibrary.deviceMesh.map', 'Topology map')}
            </span>
          }
        >
          <div className="h-96 overflow-hidden">{map}</div>
        </CollapsibleCard>
      )}

      <DataTable
        columns={columns}
        rows={topology.nodes}
        rowKey={(n) => n.nodeKey}
        onRowClick={(n) => setSelectedKey(n.nodeKey)}
        rowClassName={(n) => (n.nodeKey === selectedKey ? 'bg-surface-hover' : undefined)}
        maxBodyHeight={TABLE_SCROLL_MAX_H}
        defaultSort={{ columnKey: 'node', dir: 'asc' }}
        emptyMessage={t('uiLibrary.deviceMesh.noNodes', 'No nodes in this mesh yet.')}
      />

      {selectedNode !== null && (
        <MeshPageNodeDialog
          api={api}
          networkId={networkId}
          node={selectedNode}
          topology={topology}
          features={features}
          {...(removeMessage === undefined ? {} : { removeMessage })}
          onClose={() => setSelectedKey(null)}
          onChanged={reload}
        />
      )}
    </div>
  )
}

interface ScanBarProps {
  readonly running: boolean
  readonly readAt: number | null
  readonly result: {
    readonly readNodes: number
    readonly failedNodes: number
    readonly skippedNodes: number
  } | null
  readonly scanError: string | null
  readonly actionError: string | null
  readonly onStart: () => void
}

function ScanBar({
  running,
  readAt,
  result,
  scanError,
  actionError,
  onStart,
}: ScanBarProps): ReactNode {
  const t = useUiText()
  const lastScan =
    formatLastSeen(readAt, t) ?? t('uiLibrary.deviceMesh.neverScanned', 'Never scanned')
  const failure = actionError ?? scanError
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-foreground-muted">
          {readAt === null
            ? lastScan
            : t('uiLibrary.deviceMesh.lastScan', 'Last scan: {{when}}', { when: lastScan })}
        </span>
        <Button
          size="sm"
          variant={readAt === null ? 'primary' : 'outline'}
          disabled={running}
          onClick={onStart}
        >
          <Radar className="h-3.5 w-3.5" aria-hidden />
          {running
            ? t('uiLibrary.deviceMesh.scanning', 'Scanning…')
            : t('uiLibrary.deviceMesh.scanNetwork', 'Scan network')}
        </Button>
      </div>
      <p className="text-caption text-foreground-subtle">
        {running
          ? t(
              'uiLibrary.deviceMesh.scanRunning',
              'Scanning: this can take up to 3 minutes, every router is asked for its neighbours.',
            )
          : t(
              'uiLibrary.deviceMesh.scanHint',
              'A scan can take up to 3 minutes and asks every router for its neighbours; links and LQI appear once it finishes.',
            )}
      </p>
      {result !== null && !running && (
        <p className="text-caption text-foreground-subtle">
          {t(
            'uiLibrary.deviceMesh.scanResult',
            '{{read}} read, {{failed}} failed, {{skipped}} skipped.',
            { read: result.readNodes, failed: result.failedNodes, skipped: result.skippedNodes },
          )}
        </p>
      )}
      {failure !== null && !running && (
        <ErrorBox
          message={t('uiLibrary.deviceMesh.scanFailed', 'The scan failed: {{reason}}', {
            reason: failure,
          })}
        />
      )}
    </div>
  )
}

interface JoinPanelProps {
  readonly api: MeshPageApi
  readonly networkId: string
  readonly maxS: number | null
  /** The routers a node may join through; `null` = the network does not offer the choice. */
  readonly routers: readonly { readonly value: string; readonly label: string }[] | null
  readonly takesInstallCode: boolean
  readonly open: boolean
  readonly closesAt: number | null
  /** What joined or left since the window last opened. */
  readonly events: readonly MeshJoinEvent[]
  readonly clockOffsetMs: number
  readonly onChanged: () => void
}

function JoinPanel({
  api,
  networkId,
  maxS,
  routers,
  takesInstallCode,
  open,
  closesAt,
  events,
  clockOffsetMs,
  onChanged,
}: JoinPanelProps): ReactNode {
  const t = useUiText()
  const [seconds, setSeconds] = useState(
    maxS === null ? DEFAULT_JOIN_S : Math.min(DEFAULT_JOIN_S, maxS),
  )
  const [via, setVia] = useState('')
  const [installCode, setInstallCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(() => Date.now())

  useEffect(() => {
    if (!open) return
    const id = setInterval(() => setTick(Date.now()), 1000)
    return () => clearInterval(id)
  }, [open])

  const left = open ? joinSecondsLeft(closesAt, tick + clockOffsetMs) : null
  const send = (durationS: number): void => {
    setBusy(true)
    setError(null)
    const request: MeshPageJoinRequest = {
      durationS,
      ...(durationS > 0 && routers !== null && via !== '' ? { viaDeviceId: Number(via) } : {}),
      ...(durationS > 0 && takesInstallCode && installCode.trim() !== ''
        ? { credential: { kind: 'install-code', value: installCode.trim() } }
        : {}),
    }
    api.openJoin(networkId, request).then(
      () => {
        setInstallCode('')
        setBusy(false)
        onChanged()
      },
      (err: unknown) => {
        setBusy(false)
        setError(errorText(err))
      },
    )
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-foreground">
          {t('uiLibrary.deviceMesh.permitJoin', 'Permit join')}
        </span>
        {open ? (
          <>
            <StatusBadge status="online" size="sm" />
            <span className="text-xs text-foreground-muted">
              {left === null
                ? t('uiLibrary.deviceMesh.joinOpen', 'Open')
                : t('uiLibrary.deviceMesh.joinCountdown', 'Closes in {{seconds}} s', {
                    seconds: left,
                  })}
            </span>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => send(0)}>
              {t('uiLibrary.deviceMesh.joinClose', 'Close')}
            </Button>
          </>
        ) : (
          <>
            <DurationInput
              value={seconds}
              onChange={setSeconds}
              storageUnit="s"
              units={['minutes', 'seconds']}
              min={1}
              {...(maxS === null ? {} : { max: maxS })}
              disabled={busy}
              aria-label={t('uiLibrary.deviceMesh.joinDuration', 'Join window')}
            />
            <Button size="sm" disabled={busy || seconds < 1} onClick={() => send(seconds)}>
              <UserPlus className="h-3.5 w-3.5" aria-hidden />
              {t('uiLibrary.deviceMesh.joinOpenAction', 'Open network')}
            </Button>
          </>
        )}
      </div>
      {!open && (routers !== null || takesInstallCode) && (
        <div className="flex flex-wrap items-center gap-2">
          {routers !== null && (
            <Select
              value={via}
              options={[
                { value: '', label: t('uiLibrary.deviceMesh.joinAnyRouter', 'Any router') },
                ...routers,
              ]}
              onChange={(e) => setVia(e.target.value)}
              disabled={busy}
              aria-label={t('uiLibrary.deviceMesh.joinVia', 'Join through')}
            />
          )}
          {takesInstallCode && (
            <Input
              type="password"
              autoComplete="off"
              value={installCode}
              onChange={(e) => setInstallCode(e.target.value)}
              disabled={busy}
              placeholder={t('uiLibrary.deviceMesh.joinInstallCode', 'Install code (optional)')}
              aria-label={t('uiLibrary.deviceMesh.joinInstallCode', 'Install code (optional)')}
            />
          )}
        </div>
      )}
      {events.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-xs text-foreground-muted">
          {events.map((event) => (
            <li key={`${event.nodeKey}:${event.stage}:${event.at}`}>
              {t('uiLibrary.deviceMesh.joinEvent', '{{node}}: {{stage}}', {
                node: event.label,
                stage: joinStageLabel(event.stage, t),
              })}
              {event.error === undefined ? '' : ` (${event.error})`}
            </li>
          ))}
        </ul>
      )}
      {error !== null && <ErrorBox message={error} />}
    </div>
  )
}

function joinStageLabel(stage: MeshJoinEvent['stage'], t: ReturnType<typeof useUiText>): string {
  switch (stage) {
    case 'announced':
      return t('uiLibrary.deviceMesh.joinStageAnnounced', 'Announced')
    case 'interviewing':
      return t('uiLibrary.deviceMesh.joinStageInterviewing', 'Interviewing')
    case 'ready':
      return t('uiLibrary.deviceMesh.joinStageReady', 'Joined')
    case 'failed':
      return t('uiLibrary.deviceMesh.joinStageFailed', 'Failed')
    case 'left':
      return t('uiLibrary.deviceMesh.joinStageLeft', 'Left')
  }
}
