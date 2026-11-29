/**
 * Network → Device networks: every mesh network of every provider of the
 * `device-mesh` capability (a Matter fabric over Thread or Wi-Fi today, Zigbee
 * later). Cap-derived: nothing here names a protocol. The selected node lives in
 * the URL (`?node=<deviceId>`), so a device page can link straight to it.
 *
 * A sibling of "Mesh networks" (the VPN meshes), not a kind of it: those are
 * integration instances with credentials; these are read from devices.
 */
import {
  Badge,
  Button,
  EmptyState,
  ErrorBox,
  PageHeaderActions,
  SectionCard,
  Skeleton,
  trpc,
  useAddonsList,
  useMeshNetworks,
  useMeshNetworkTitle,
  useMeshTransportLabel,
  useUiText,
  networkHasDevice,
  SECTION_BODY,
} from '@dominevo/ui-library'
import { RefreshCw, Waypoints } from 'lucide-react'
import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  groupByProvider,
  providerPillsOf,
  selectedProvider,
} from '../../components/device-mesh/device-networks-model'
import { InstanceProviderPills } from '../../components/instances/InstanceProviderPills'
import { providerNamesByAddon } from '../../components/instances/instances-model'
import { MeshNetworkView } from '../../components/device-mesh/MeshNetworkView'

/** The provider whose networks are shown (`?provider=<addonId>`). */
const PROVIDER_PARAM = 'provider'

export function parseNodeParam(raw: string | null): number | null {
  if (raw === null) return null
  const n = Number(raw)
  return Number.isInteger(n) && n >= 0 ? n : null
}

export function DeviceNetworksPage() {
  const t = useUiText()
  const [params, setParams] = useSearchParams()
  const mesh = useMeshNetworks()
  const networkTitle = useMeshNetworkTitle()
  const transportLabel = useMeshTransportLabel()
  const focused = parseNodeParam(params.get('node'))
  const addons = useAddonsList()
  const names = useMemo(() => providerNamesByAddon(addons.data ?? []), [addons.data])
  const networks = mesh.networks
  const rootIds = useMemo(
    () => [...new Set((networks ?? []).map((n) => n.rootDeviceId))],
    [networks],
  )
  // A network belongs to the addon that owns the device it was read through.
  const owners = trpc.useQueries((q) =>
    rootIds.map((deviceId) => q.deviceManager.getDevice({ deviceId })),
  )
  const ownersPending = owners.some((o) => o.isPending)
  const addonOf = new Map<number, string>()
  owners.forEach((o, i) => {
    const id = rootIds[i]
    if (id !== undefined && o.data != null) addonOf.set(id, o.data.addonId)
  })
  const groups = groupByProvider(networks ?? [], addonOf)

  const select = (deviceId: number | null): void => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (deviceId === null) next.delete('node')
        else next.set('node', String(deviceId))
        return next
      },
      { replace: true },
    )
  }

  const selectProvider = (addonId: string): void => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set(PROVIDER_PARAM, addonId)
        next.delete('node')
        return next
      },
      { replace: true },
    )
  }

  if (
    mesh.presence === 'pending' ||
    ownersPending ||
    (mesh.presence === 'present' && mesh.networks === undefined && !mesh.isError)
  ) {
    return <Skeleton className="h-40 w-full" />
  }
  if (mesh.presence === 'unknown' || mesh.isError) {
    return (
      <ErrorBox
        message={t('uiLibrary.deviceMesh.loadFailed', 'The mesh could not be read.')}
        onRetry={mesh.refetch}
      />
    )
  }
  if (mesh.presence === 'absent' || mesh.networks === undefined || mesh.networks.length === 0) {
    return (
      <EmptyState
        icon={Waypoints}
        title={t('uiLibrary.deviceMesh.emptyTitle', 'No device networks')}
        description={t(
          'uiLibrary.deviceMesh.emptyDescription',
          'Matter and Zigbee devices that report their mesh appear here once an integration that provides it is set up.',
        )}
      />
    )
  }
  const focusedMissing =
    focused !== null && !mesh.networks.some((n) => networkHasDevice(n, focused))
  const selectedAddon = selectedProvider(groups, params.get(PROVIDER_PARAM), focused)
  const selectedGroup = groups.find((g) => g.addonId === selectedAddon)
  return (
    <SectionCard
      headingId="device-networks"
      title={t('uiLibrary.deviceMesh.title', 'Device networks')}
      icon={Waypoints}
    >
      <p className="px-3 pt-2 text-xs text-foreground-muted">
        {t(
          'uiLibrary.deviceMesh.subtitle',
          'Mesh networks read from the devices of each integration that reports one.',
        )}
      </p>
      <PageHeaderActions>
        <Button variant="outline" size="sm" disabled={mesh.isFetching} onClick={mesh.refetch}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          {t('uiLibrary.deviceMesh.refresh', 'Refresh')}
        </Button>
      </PageHeaderActions>
      <InstanceProviderPills
        pills={providerPillsOf(groups, names)}
        selected={selectedAddon}
        onSelect={(addonId) => {
          if (addonId !== null) selectProvider(addonId)
        }}
        fallbackIcon={Waypoints}
      />
      <div className={`flex flex-col gap-6 ${SECTION_BODY}`}>
        {focusedMissing && (
          <ErrorBox
            variant="warning"
            message={t(
              'uiLibrary.deviceMesh.nodeNotFound',
              'This device does not appear in the topology that was read.',
            )}
          />
        )}
        {mesh.truncated && (
          <ErrorBox
            variant="warning"
            message={t(
              'uiLibrary.deviceMesh.truncated',
              'Only the first devices were checked; some networks may be missing.',
            )}
          />
        )}
        {selectedGroup?.networks.map((network, index) => (
          <section
            key={`${network.topology?.network?.id ?? 'failed'}-${network.rootDeviceId}`}
            className="flex flex-col gap-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">
                {networkTitle(network.topology?.network ?? null, index)}
              </h2>
              {network.topology?.network != null && (
                <>
                  <Badge variant="neutral">
                    {transportLabel(network.topology.network.technology)}
                  </Badge>
                  {network.topology.network.channel !== null && (
                    <Badge variant="neutral">
                      {t('uiLibrary.deviceMesh.channel', 'Channel {{n}}', {
                        n: network.topology.network.channel,
                      })}
                    </Badge>
                  )}
                </>
              )}
            </div>
            <MeshNetworkView
              network={network}
              providerAddonId={selectedGroup.addonId}
              selectedDeviceId={
                focused !== null && networkHasDevice(network, focused) ? focused : null
              }
              onSelectDevice={select}
              onRetry={mesh.refetch}
            />
          </section>
        ))}
      </div>
    </SectionCard>
  )
}
