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

/** `deviceManager.getDevice` for the camera: the facts the slim list row does not carry. */
export const RAW_CAMERA_RECORD = {
  ...RAW_CAMERA,
  features: ['rebootable', 'battery-operated', 'resyncable'],
  ownerUserId: 'u1',
  display: { icon: 'cctv' },
  metadata: { firmware: '1.2', model: 'X1', zone: 'north', manufacturer: 'Acme', nested: { a: 1 } },
  identifiers: {
    ip: { value: '10.0.0.7', origin: 'derived' },
    mac: [{ value: 'aa:bb', origin: 'reported' }],
    unknownKind: { value: 'x', origin: 'reported' },
  },
}

export const RAW_DEVICE_BINDINGS = {
  deviceId: 101,
  entries: [
    {
      capName: 'streaming',
      providerAddonId: 'provider-rtsp',
      providerNodeId: 'hub',
      nativeAddonId: 'provider-rtsp',
    },
    {
      capName: 'device-status',
      providerAddonId: 'provider-rtsp',
      providerNodeId: 'hub',
      nativeAddonId: 'provider-rtsp',
    },
    {
      capName: 'object-detection',
      providerAddonId: 'pipeline',
      providerNodeId: 'agent-1',
      nativeAddonId: 'provider-rtsp',
    },
    {
      capName: 'device-admin-link',
      providerAddonId: 'provider-rtsp',
      providerNodeId: 'hub',
      nativeAddonId: 'provider-rtsp',
    },
  ],
}

export const RAW_INTEGRATIONS = [
  {
    id: 'rtsp-1',
    addonId: 'provider-rtsp',
    name: 'Front RTSP',
    enabled: true,
    processState: 'running',
  },
  {
    id: 'mqtt-1',
    addonId: 'provider-mqtt',
    name: 'House MQTT',
    enabled: true,
    processState: 'running',
  },
]

export const RAW_POWER_LINKED = {
  linked: true,
  switchDeviceId: 300,
  switchName: 'Porch plug',
  switchOn: true,
  switchOnline: true,
  restartInProgress: false,
  offSeconds: 5,
}

export const RAW_STATE = {
  battery: { level: 41.6, charging: 'solar', sleeping: false },
  'network-link': { type: 'wifi', signal: 72, ssid: 'Home' },
  motion: { detected: true, zones: ['a'], since: null },
}

export const RAW_IDENTITY_LINKS = {
  status: 'answered',
  links: [
    {
      id: 'l1',
      kind: 'poe-power',
      state: 'linked',
      a: { addonId: 'provider-unifi', stableId: 'port-3', deviceId: 201 },
      b: { addonId: 'provider-rtsp', stableId: 'cam-front', deviceId: 101 },
    },
    {
      id: 'l2',
      kind: 'same-device',
      state: 'proposed',
      a: { addonId: 'provider-rtsp', stableId: 'cam-front', deviceId: 101 },
      b: { addonId: 'provider-onvif', stableId: 'onvif-9', deviceId: null },
    },
    {
      id: 'l3',
      kind: 'same-device',
      state: 'dismissed',
      a: { addonId: 'provider-rtsp', stableId: 'cam-front', deviceId: 101 },
      b: { addonId: 'x', stableId: 'y', deviceId: null },
    },
  ],
}

export const RAW_METRICS = {
  deviceId: 101,
  detectionMode: 'on-motion',
  configuredFps: 5,
  actualFps: 4.8,
  queueDepth: 0,
  avgInferenceTimeMs: 31,
  droppedFrames: 2,
  phase: 'watching',
}

export const RAW_STREAM_STATS = {
  deviceId: 101,
  streams: {
    main: {
      nominalBitrateKbps: 4000,
      observedBitrateKbps: 850,
      peakBitrateKbps: 5200,
      packetLossPercent: 2.5,
      lastUpdated: 1,
    },
  },
}

export const RAW_LOG_PAGE = {
  source: 'ring',
  done: true,
  entries: [
    {
      id: 'b',
      timestamp: '2026-01-01T10:00:01Z',
      level: 'warn',
      message: 'stream stalled',
      tags: { deviceId: 101 },
    },
    {
      id: 'a',
      timestamp: '2026-01-01T10:00:00Z',
      level: 'info',
      message: 'stream opened',
      tags: { deviceId: 101 },
    },
  ],
}
