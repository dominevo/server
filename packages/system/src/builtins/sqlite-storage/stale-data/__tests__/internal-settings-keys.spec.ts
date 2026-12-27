/**
 * The settings keys the hub's own addons keep for themselves are named to the stale-data audit, so a
 * clean-up is never offered for them (planning#1668). Losing `nextDeviceId` alone would hand a new
 * device the number of an existing one.
 *
 * Disarm: remove `internalSettingsKeys` from either addon and its cases fail.
 */
import { describe, expect, it } from 'vitest'
import { DeviceManagerAddon } from '../../../device-manager/device-manager.addon.js'
import { LocalAuthAddon } from '../../../local-auth/local-auth.addon.js'

const DEVICE_MANAGER = [
  'nextDeviceId',
  '_deviceAliasBackfillVersion',
  '_linkedDevicesManualBackfillVersion',
  'locationBackfillVersion',
  '_reservedAliases',
  'deviceBindings',
  'field-claims-index',
  'locations',
  'locationIcons',
  'locationDescriptions',
  'siteZones',
  'locationZones',
  'roleDisplayDefaults',
]

describe('the settings keys the hub addons keep for themselves', () => {
  it.each(DEVICE_MANAGER)('device-manager declares %s', async (key) => {
    expect((await new DeviceManagerAddon().getDeclaredSettingsKeys()).keys).toContain(key)
  })

  it('local-auth declares the permissions given to a role', async () => {
    expect((await new LocalAuthAddon().getDeclaredSettingsKeys()).keys).toContain(
      'featureRoleOverrides',
    )
  })
})
