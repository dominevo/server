/**
 * Details of one mesh node, adopted or not, in a dialog: picture, identity, firmware, power,
 * interview, address, link quality, endpoints with their clusters, the links the map knows and
 * the Thread neighbours and routes the node reports. What the provider holds is shown as it is;
 * a field the node did not report is "—", a failed read an error, never `0`. A node nobody
 * adopted is asked through the provider's own device and marked "Not adopted". "Read now" is
 * the only way a battery node is asked anything, and only an adopted node has it.
 */
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  ErrorBox,
  formatLastSeen,
  linksOfNode,
  Skeleton,
  StatusBadge,
  useDeviceMeshGetNodeDiagnostics,
  useDeviceMeshReadNow,
  useUiText,
  type DataColumn,
} from '@dominevo/ui-library'
import type {
  MeshLink,
  MeshNode,
  MeshNodeDiagnostics,
  MeshNodeEndpoint,
  MeshThreadNeighbor,
  MeshThreadRoute,
  MeshTopology,
} from '@dominevo/types'
import { RefreshCw } from 'lucide-react'
import { MeshNodeImage } from './MeshNodeImage'
import { statusOf } from './mesh-node-status'

const UNKNOWN = '—'
const num = (v: number | null | undefined): string =>
  v === null || v === undefined ? UNKNOWN : String(v)
const text = (v: string | null | undefined): string =>
  v === null || v === undefined || v === '' ? UNKNOWN : v

export interface MeshNodeDetailProps {
  readonly node: MeshNode
  readonly topology: MeshTopology
  /** The provider's own device (the mesh root): it answers for a node nobody adopted. */
  readonly rootDeviceId: number
  readonly onClose: () => void
}

export function MeshNodeDetail({ node, topology, rootDeviceId, onClose }: MeshNodeDetailProps) {
  const t = useUiText()
  const adoptedId = node.deviceId
  const adopted = adoptedId !== null
  const input = adopted
    ? { deviceId: adoptedId }
    : { deviceId: rootDeviceId, nodeKey: node.nodeKey }
  const diagnostics = useDeviceMeshGetNodeDiagnostics(input)
  const readNow = useDeviceMeshReadNow({
    onSuccess: () => void diagnostics.refetch(),
  })
  const d: MeshNodeDiagnostics | undefined = diagnostics.data
  const readError = readNow.data !== undefined && !readNow.data.readOk ? readNow.data.error : null
  const links = linksOfNode(topology, node.nodeKey)
  const labelOf = (key: string): string =>
    topology.nodes.find((n) => n.nodeKey === key)?.label ?? key
  const online = d?.online !== undefined ? d.online : node.online
  const imageRef = d?.imageRef ?? node.imageRef
  const vendor = d?.manufacturer ?? node.manufacturer ?? node.vendor ?? d?.vendor
  const model = d?.model ?? node.model ?? d?.product
  const product = [vendor, model].filter((x) => x !== null && x !== undefined).join(' ')

  const neighborColumns: readonly DataColumn<MeshThreadNeighbor>[] = [
    {
      key: 'ext',
      mobile: 'primary',
      header: t('uiLibrary.deviceMesh.extAddress', 'Address'),
      render: (r) => r.extAddress,
    },
    {
      key: 'lqi',
      mobile: 'keep',
      header: 'LQI',
      align: 'right',
      render: (r) => num(r.lqi),
      sortValue: (r) => r.lqi,
    },
    {
      key: 'rssi',
      mobile: 'detail',
      header: 'RSSI',
      align: 'right',
      render: (r) => num(r.averageRssi),
      sortValue: (r) => r.averageRssi,
    },
    {
      key: 'child',
      mobile: 'hidden',
      header: t('uiLibrary.deviceMesh.child', 'Child'),
      render: (r) =>
        r.isChild === null
          ? UNKNOWN
          : r.isChild
            ? t('uiLibrary.deviceMesh.yes', 'Yes')
            : t('uiLibrary.deviceMesh.no', 'No'),
      notSortableReason: 'Yes / No',
    },
  ]
  const routeColumns: readonly DataColumn<MeshThreadRoute>[] = [
    {
      key: 'ext',
      mobile: 'primary',
      header: t('uiLibrary.deviceMesh.extAddress', 'Address'),
      render: (r) => r.extAddress,
    },
    {
      key: 'cost',
      mobile: 'keep',
      header: t('uiLibrary.deviceMesh.pathCost', 'Path cost'),
      align: 'right',
      render: (r) => num(r.pathCost),
      sortValue: (r) => r.pathCost,
    },
    {
      key: 'in',
      mobile: 'detail',
      header: t('uiLibrary.deviceMesh.lqiIn', 'LQI in'),
      align: 'right',
      render: (r) => num(r.lqiIn),
      sortValue: (r) => r.lqiIn,
    },
    {
      key: 'out',
      mobile: 'detail',
      header: t('uiLibrary.deviceMesh.lqiOut', 'LQI out'),
      align: 'right',
      render: (r) => num(r.lqiOut),
      sortValue: (r) => r.lqiOut,
    },
  ]
  const linkColumns: readonly DataColumn<{
    peerKey: string
    link: MeshLink
  }>[] = [
    {
      key: 'peer',
      mobile: 'primary',
      header: t('uiLibrary.deviceMesh.linkPeer', 'Peer'),
      render: (r) => labelOf(r.peerKey),
      sortValue: (r) => labelOf(r.peerKey),
    },
    {
      key: 'kind',
      mobile: 'keep',
      header: t('uiLibrary.deviceMesh.linkKind', 'Kind'),
      render: (r) =>
        r.link.kind === 'route'
          ? t('uiLibrary.deviceMesh.kindRoute', 'Route')
          : t('uiLibrary.deviceMesh.kindNeighbor', 'Neighbour'),
      sortValue: (r) => r.link.kind,
    },
    {
      key: 'lqi',
      mobile: 'keep',
      header: 'LQI',
      align: 'right',
      render: (r) => num(r.link.lqi),
      sortValue: (r) => r.link.lqi,
    },
  ]
  const endpointColumns: readonly DataColumn<MeshNodeEndpoint>[] = [
    {
      key: 'id',
      mobile: 'primary',
      header: t('uiLibrary.deviceMesh.endpoints', 'Endpoints'),
      render: (e) =>
        t('uiLibrary.deviceMesh.endpointTitle', 'Endpoint {{id}}', {
          id: e.id,
        }),
      sortValue: (e) => e.id,
    },
    {
      key: 'in',
      mobile: 'keep',
      header: t('uiLibrary.deviceMesh.clustersIn', 'In'),
      render: (e) => (e.inputClusters.length === 0 ? UNKNOWN : e.inputClusters.join(', ')),
      notSortableReason: 'Cluster list',
    },
    {
      key: 'out',
      mobile: 'detail',
      header: t('uiLibrary.deviceMesh.clustersOut', 'Out'),
      render: (e) => (e.outputClusters.length === 0 ? UNKNOWN : e.outputClusters.join(', ')),
      notSortableReason: 'Cluster list',
    },
  ]
  const yesNo = (v: boolean | null | undefined): string =>
    v === null || v === undefined
      ? UNKNOWN
      : v
        ? t('uiLibrary.deviceMesh.yes', 'Yes')
        : t('uiLibrary.deviceMesh.no', 'No')
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="lg" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <MeshNodeImage imageRef={imageRef} alt={node.label} size="lg" />
            <div className="flex min-w-0 flex-col gap-1">
              <DialogTitle>
                {t('uiLibrary.deviceMesh.nodeDetail', 'Node: {{label}}', {
                  label: node.label,
                })}
              </DialogTitle>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={statusOf(online)} />
                {!adopted && (
                  <Badge variant="neutral">
                    {t('uiLibrary.deviceMesh.notAdopted', 'Not adopted')}
                  </Badge>
                )}
              </div>
              {d?.description != null && (
                <p className="text-xs text-foreground-muted">{d.description}</p>
              )}
            </div>
          </div>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-3">
            {readError !== null && <ErrorBox variant="warning" message={readError} />}
            {diagnostics.isPending && <Skeleton className="h-24 w-full" />}
            {diagnostics.isError && (
              <ErrorBox
                message={t('uiLibrary.deviceMesh.diagFailed', 'The node report could not be read.')}
                onRetry={() => void diagnostics.refetch()}
              />
            )}
            {d !== undefined && (
              <dl className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 text-sm">
                <Fact label={t('uiLibrary.deviceMesh.product', 'Product')} value={text(product)} />
                <Fact
                  label={t('uiLibrary.deviceMesh.modelId', 'Model ID')}
                  value={text(d.modelId)}
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.firmware', 'Firmware')}
                  value={text(d.softwareVersion)}
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.dateCode', 'Date code')}
                  value={text(d.dateCode)}
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.powerSource', 'Power source')}
                  value={text(d.powerSource)}
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.interview', 'Interview')}
                  value={text(d.interviewState)}
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.supported', 'Supported')}
                  value={yesNo(d.supported)}
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.extAddress', 'Address')}
                  value={text(d.address)}
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.networkAddress', 'Network address')}
                  value={num(d.networkAddress)}
                />
                <Fact label="LQI" value={num(d.lqi ?? node.lqi)} />
                <Fact
                  label={t('uiLibrary.deviceMesh.lastSeen', 'Last seen')}
                  value={
                    d.lastSeenAt === undefined || d.lastSeenAt === null
                      ? UNKNOWN
                      : (formatLastSeen(d.lastSeenAt, t) ?? UNKNOWN)
                  }
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.uptime', 'Uptime')}
                  value={d.uptimeS === null ? UNKNOWN : `${Math.round(d.uptimeS / 3600)} h`}
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.reboots', 'Reboots')}
                  value={num(d.rebootCount)}
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.faults', 'Network faults')}
                  value={
                    d.networkFaults === null
                      ? UNKNOWN
                      : d.networkFaults.length === 0
                        ? t('uiLibrary.deviceMesh.noFaults', 'None')
                        : d.networkFaults.join(', ')
                  }
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.fabrics', 'Fabrics')}
                  value={
                    d.fabrics === null
                      ? UNKNOWN
                      : d.fabrics.map((f) => f.label ?? `#${f.fabricIndex}`).join(', ') || UNKNOWN
                  }
                />
                <Fact
                  label={t('uiLibrary.deviceMesh.lastRead', 'Last read')}
                  value={formatLastSeen(d.readAt, t) ?? t('uiLibrary.deviceMesh.never', 'Never')}
                />
              </dl>
            )}
            {d?.endpoints != null && d.endpoints.length > 0 && (
              <DataTable
                columns={endpointColumns}
                rows={d.endpoints}
                rowKey={(e) => e.id}
                pageSize={10}
              />
            )}
            {links.length > 0 && (
              <DataTable
                columns={linkColumns}
                rows={links}
                rowKey={(r) => `${r.peerKey}|${r.link.kind}`}
                defaultSort={{ columnKey: 'lqi', dir: 'desc' }}
                pageSize={10}
              />
            )}
            {d?.thread != null && d.thread.neighbors !== null && d.thread.neighbors.length > 0 && (
              <DataTable
                columns={neighborColumns}
                rows={d.thread.neighbors}
                rowKey={(r) => r.extAddress}
                pageSize={10}
              />
            )}
            {d?.thread != null && d.thread.routes !== null && d.thread.routes.length > 0 && (
              <DataTable
                columns={routeColumns}
                rows={d.thread.routes}
                rowKey={(r) => r.extAddress}
                pageSize={10}
              />
            )}
            {adoptedId !== null && (
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={readNow.isPending}
                  onClick={() => readNow.mutate({ deviceId: adoptedId })}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                  {t('uiLibrary.deviceMesh.readNow', 'Read now')}
                </Button>
              </div>
            )}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

function Fact({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 min-w-0">
      <dt className="text-xs text-foreground-subtle shrink-0">{label}</dt>
      <dd className="text-foreground text-right min-w-0 truncate" title={value}>
        {value}
      </dd>
    </div>
  )
}
