/**
 * The Devices page "Add device" flow and its By integration view: Reolink with two instances
 * (a Home Hub and the standalone cameras), Homematic with one, ONVIF single-instance already set
 * up, Hue installed with none. Invented data.
 */
import { defineFixtures } from './_define'

function type(
  addonId: string,
  name: string,
  instanceMode: 'single' | 'multiple',
  ids: readonly string[],
) {
  return {
    addonId,
    name,
    description: `${name} devices`,
    iconUrl: null,
    color: 'primary',
    instanceMode,
    mode: 'standalone',
    discoveryMode: 'manual',
    kind: 'device-provider',
    brokerKind: null,
    supportsLocationImport: false,
    canTest: false,
    canAdd: instanceMode === 'multiple' || ids.length === 0,
    existingInstances: ids.map((id) => ({ id, name: id })),
  }
}

const row = (id: string, addonId: string, name: string) => ({
  id,
  addonId,
  name,
  enabled: true,
  info: {},
  createdAt: 0,
  updatedAt: 0,
  processState: 'running',
})

const device = (id: number, integrationId: string, addonId: string, name: string) => ({
  id,
  stableId: `fx-${String(id)}`,
  addonId,
  integrationId,
  type: 'camera',
  name,
  location: null,
  disabled: false,
  parentDeviceId: null,
  role: null,
  online: true,
  probed: true,
  features: [],
  isCamera: true,
  config: {},
  secretConfigPaths: [],
  metadata: {},
})

const instance = (
  id: string,
  name: string,
  kind: string,
  addDevice: 'scan' | 'children' | 'none',
) => ({
  id,
  name,
  configured: true,
  enabled: true,
  kind,
  formValues: {},
  addDevice,
})

export default defineFixtures({
  area: 'devices-add-flow',
  description: 'Add device flow: two-instance, one-instance, single-mode and not-set-up providers',
  handlers: {
    'integrations.getAvailableTypes': [
      type('provider-reolink', 'Reolink', 'multiple', ['int_hub', 'int_cams']),
      type('provider-homematic', 'Homematic', 'multiple', ['int_ccu']),
      type('provider-onvif', 'ONVIF', 'single', ['int_onvif']),
      type('provider-hue', 'Philips Hue', 'multiple', []),
    ],
    'integrations.list': [
      row('int_hub', 'provider-reolink', 'Garage Home Hub'),
      row('int_cams', 'provider-reolink', 'Standalone cameras'),
      row('int_ccu', 'provider-homematic', 'Homematic CCU'),
      row('int_onvif', 'provider-onvif', 'ONVIF'),
    ],
    'addons.listCapabilityProviders': [
      { addonId: 'provider-reolink', isActive: true, capName: 'integration-instances' },
      { addonId: 'provider-homematic', isActive: true, capName: 'integration-instances' },
    ],
    'integrationInstances.getInstance': (i: { id?: string }) =>
      i.id === 'int_hub'
        ? instance('int_hub', 'Garage Home Hub', 'hub', 'children')
        : i.id === 'int_ccu'
          ? instance('int_ccu', 'Homematic CCU', 'ccu', 'children')
          : instance('int_cams', 'Standalone cameras', 'standalone', 'scan'),
    'integrationInstances.describe': {
      kinds: [],
      discovery: { mode: 'lan', scopedToInstance: false },
    },
    'deviceManager.listAll': [
      device(1, 'int_hub', 'provider-reolink', 'Garage door'),
      device(2, 'int_hub', 'provider-reolink', 'Garage yard'),
      device(3, 'int_cams', 'provider-reolink', 'Porch'),
      device(4, 'int_ccu', 'provider-homematic', 'Hallway sensor'),
      device(5, 'int_onvif', 'provider-onvif', 'Driveway'),
    ],
  },
})
