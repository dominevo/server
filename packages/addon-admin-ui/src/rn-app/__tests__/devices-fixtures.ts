/** Hub answers of the Devices section as they arrive on the wire (unparsed), shared by its specs. */
export const RAW_CAMERA = {
  id: 101,
  stableId: 'cam-front',
  addonId: 'provider-rtsp',
  type: 'camera',
  name: 'Front door',
  alias: 'front_door',
  location: 'Porch',
  integrationId: 'rtsp-1',
  disabled: false,
  online: true,
  isCamera: true,
  parentDeviceId: null,
  features: [],
  config: {},
}

export const RAW_BOX = {
  ...RAW_CAMERA,
  id: 200,
  stableId: 'box',
  addonId: 'provider-mqtt',
  type: 'container',
  name: 'Boiler room',
  alias: undefined,
  location: null,
  integrationId: undefined,
  isCamera: false,
}

export const RAW_SENSOR = {
  ...RAW_BOX,
  id: 201,
  stableId: 'box-temp',
  type: 'sensor',
  name: 'Boiler temperature',
  online: false,
  parentDeviceId: 200,
}

export const RAW_PUMP = {
  ...RAW_BOX,
  id: 202,
  stableId: 'box-pump',
  type: 'heat-pump',
  name: 'Annex pump',
  disabled: true,
  parentDeviceId: 200,
}

export const RAW_DEVICES = [RAW_PUMP, RAW_SENSOR, RAW_BOX, RAW_CAMERA]

const entry = (providerNodeId: string): Readonly<Record<string, string>> => ({
  capName: 'x',
  providerAddonId: 'a',
  providerNodeId,
  nativeAddonId: 'a',
})

export const RAW_BINDINGS = [
  { deviceId: 101, entries: [entry('hub'), entry('agent-1'), entry('hub')] },
  { deviceId: 201, entries: [entry('hub')] },
  { deviceId: 200, entries: [] },
]

export const RAW_NODE_DIRECTORY = {
  complete: true,
  nodes: [
    { id: 'hub', name: 'Hub', isHub: true, isOnline: true },
    { id: 'agent-1', name: 'Garage', isHub: false, isOnline: true },
  ],
}

export const RAW_SWITCHES = {
  deviceId: 101,
  fetchedAt: 1,
  switches: [
    {
      id: 'recording',
      label: 'Recording',
      costWhenOff: 'Nothing is recorded from this camera.',
      available: true,
      enabled: true,
      authority: { kind: 'recording-config' },
    },
    {
      id: 'object-detection',
      label: 'Object detection',
      costWhenOff: 'No detections.',
      available: false,
      unavailableReason: 'no-provider',
      enabled: false,
      authority: { kind: 'wrapper-binding', capName: 'object-detection' },
    },
  ],
}

export const RAW_LINKED = {
  mode: 'manual',
  devices: [{ deviceId: 201, name: 'Boiler temperature', location: null, features: [] }],
}
