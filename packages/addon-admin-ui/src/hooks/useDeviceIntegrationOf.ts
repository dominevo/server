import { useMemo } from 'react'

import type { Integration } from '@dominevo/types'
import {
  deviceIntegrationResolver,
  useAddonsList,
  useIntegrationsList,
  type DeviceIntegrationResolver,
} from '@dominevo/ui-library'

/**
 * The one answer to "which integration does this device belong to" for admin pages
 * (`deviceIntegrationResolver`, planning#1226): the integrations AND the installed addons are
 * part of it, so a device served by an installed addon with no integration row (personal
 * devices) is not orphan. Until BOTH queries have answered every row resolves to `unknown`.
 */
export function useDeviceIntegrationOf(): DeviceIntegrationResolver<Integration> {
  const { data: integrations } = useIntegrationsList(undefined)
  const { data: addons } = useAddonsList(undefined)
  const installedAddonIds = useMemo(() => addons?.map((a) => a.manifest.id), [addons])
  return useMemo(
    () =>
      deviceIntegrationResolver(
        installedAddonIds === undefined ? undefined : integrations,
        installedAddonIds,
      ),
    [integrations, installedAddonIds],
  )
}
