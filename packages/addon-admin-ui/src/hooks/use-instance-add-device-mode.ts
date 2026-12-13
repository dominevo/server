/**
 * What "Add device" does inside one integration instance (`scan` / `children` / `none`), asked the
 * way the integration page asks it: the instance's own `addDevice`, else the provider's
 * description default. `undefined` while unanswered or when the addon holds no instances
 * description (a legacy provider) — the caller then draws no mode line, never a guess.
 */
import { defaultAddDeviceMode } from '@dominevo/types'
import {
  useAddonsListCapabilityProviders,
  useIntegrationInstancesDescribe,
  useIntegrationInstancesGetInstance,
} from '@dominevo/ui-library'
import type { AddDeviceMode } from '../lib/add-device-targets'

export function useInstanceAddDeviceMode(
  addonId: string,
  instanceId: string,
): AddDeviceMode | undefined {
  const holders = useAddonsListCapabilityProviders({ capName: 'integration-instances' })
  const holds = (holders.data ?? []).some((p) => p.addonId === addonId)
  const instance = useIntegrationInstancesGetInstance(
    { addonId, id: instanceId },
    { retry: false, enabled: holds },
  )
  const description = useIntegrationInstancesDescribe({ addonId }, { retry: false, enabled: holds })
  if (!holds) return undefined
  if (instance.data?.addDevice !== undefined) return instance.data.addDevice
  return description.data !== undefined ? defaultAddDeviceMode(description.data) : undefined
}
