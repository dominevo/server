import { defaultAddDeviceMode } from '@dominevo/types'
import {
  useAddonsListCapabilityProviders,
  useDeviceManagerDiscoveryProviders,
  useIntegrationInstancesDescribe,
  useIntegrationInstancesGetInstance,
  useIntegrationsGetAvailableTypes,
} from '@dominevo/ui-library'
import { useMemo } from 'react'

/** What the Add device modal needs to know about one integration instance before it can draw. */
export interface AddDeviceFlowModel {
  /** `null` until the available types answered: the wrong dialog must never open in that window. */
  readonly kind: 'device-adoption' | 'device-provider' | null
  /** A LAN scan inside this instance is offered; `null` while still being asked. */
  readonly canScan: boolean | null
  /** Why the scan could not be decided (the description failed); drawn instead of a scan. */
  readonly scanFailure: string | null
  /** The instance adopts only the devices behind it (an NVR or hub). */
  readonly childrenOnly: boolean
  readonly brokerKind: string | null
  /** The broker an instance of a broker-backed integration is linked to. */
  readonly ownBrokerId: string | null
}

/**
 * The per-instance facts behind the ONE Add device modal, shared by the integration page and the
 * Devices page flow.
 *
 * Route the "add devices" surface by CAP, never by addon name: the available-types entry carries the
 * `kind` the wizard uses (`device-adoption` → broker-backed integrations; `device-provider` → the
 * config → discovery flow). `kind` stays `null` until the types resolve, because defaulting to
 * `device-provider` in that window would open the legacy dialog and raise "Provider unavailable" for
 * a `device-adoption` integration.
 *
 * Whether Add device may scan the LAN is the provider's per-instance decision
 * (`IntegrationInstance.addDevice`): `scan` scans; `children` and `none` do not. A discovery
 * provider without an instances description (legacy) keeps its scan. A failed describe / getInstance
 * shows no scan and says why. `canScan` is `null` until the answers are in.
 */
export function useAddDeviceFlowModel(addonId: string, integrationId: string): AddDeviceFlowModel {
  const { data: availableTypes, isSuccess: typesReady } = useIntegrationsGetAvailableTypes()
  const { data: discoveryProvidersData, isPending: discoveryPending } =
    useDeviceManagerDiscoveryProviders({})
  const { data: instanceHolders, isPending: holdersPending } = useAddonsListCapabilityProviders({
    capName: 'integration-instances',
  })
  const holdsInstances = (instanceHolders ?? []).some((p) => p.addonId === addonId)
  const description = useIntegrationInstancesDescribe(
    { addonId },
    { retry: false, enabled: holdsInstances },
  )
  const instance = useIntegrationInstancesGetInstance(
    { addonId, id: integrationId },
    { retry: false, enabled: holdsInstances && integrationId !== '' },
  )

  const entry = useMemo(
    () => (availableTypes ?? []).find((a) => a.addonId === addonId),
    [availableTypes, addonId],
  )
  // Addon not found in available-types after load (uninstalled/unavailable): fall back to the
  // legacy `device-provider` path, the least-surprising choice.
  const kind: AddDeviceFlowModel['kind'] =
    addonId === '' || !typesReady
      ? null
      : entry?.kind === 'device-adoption'
        ? 'device-adoption'
        : 'device-provider'
  const brokerKind = addonId === '' || !typesReady ? null : (entry?.brokerKind ?? null)

  const scan = useMemo<Pick<AddDeviceFlowModel, 'canScan' | 'scanFailure' | 'childrenOnly'>>(() => {
    if (
      discoveryPending ||
      holdersPending ||
      (holdsInstances && (description.isPending || instance.isPending))
    ) {
      return { canScan: null, scanFailure: null, childrenOnly: false }
    }
    const isProvider = (discoveryProvidersData?.providers ?? []).some((p) => p.addonId === addonId)
    if (!isProvider) return { canScan: false, scanFailure: null, childrenOnly: false }
    if (!holdsInstances) return { canScan: true, scanFailure: null, childrenOnly: false }
    const failed = description.isError
      ? description.error
      : instance.isError
        ? instance.error
        : null
    if (description.isError || instance.isError) {
      const reason = failed instanceof Error ? failed.message : ''
      return {
        canScan: false,
        scanFailure: reason.length > 0 ? reason : 'unknown error',
        childrenOnly: false,
      }
    }
    // An instance that serves no `addDevice` gets the server's own default from the description.
    const mode =
      instance.data?.addDevice ??
      (description.data !== undefined ? defaultAddDeviceMode(description.data) : 'none')
    return {
      canScan: mode === 'scan',
      scanFailure: null,
      childrenOnly: mode === 'children',
    }
  }, [
    discoveryPending,
    holdersPending,
    holdsInstances,
    description.isPending,
    description.isError,
    description.error,
    description.data,
    instance.isPending,
    instance.isError,
    instance.error,
    instance.data,
    discoveryProvidersData,
    addonId,
  ])

  const linkedBroker = instance.data?.formValues?.['brokerId']
  const ownBrokerId = typeof linkedBroker === 'string' && linkedBroker !== '' ? linkedBroker : null
  return { kind, brokerKind, ownBrokerId, ...scan }
}
