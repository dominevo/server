/** Hub answers as they arrive on the wire (unparsed), shared by the Admin app's specs. */
export const RAW_PROCESS = {
  pid: 4242,
  name: 'pipeline',
  state: 'running',
  cpuPercent: 12.4,
  memoryRss: 256 * 1024 * 1024,
  uptimeSeconds: 3_700,
  services: [],
}

export const RAW_HUB = {
  id: 'hub',
  name: 'Hub',
  hostname: 'hub.local',
  platform: 'linux',
  arch: 'x64',
  cpuModel: 'N100',
  cpuCores: 4,
  memoryMB: 16_384,
  isHub: true,
  isOnline: true,
  cpuPercent: 31.6,
  memoryPercent: 52.2,
  localIps: ['10.0.0.2'],
  processes: [RAW_PROCESS],
  rootPackage: { version: '1.4.0' },
  capabilitiesRegistered: true,
}

export const RAW_AGENT = {
  ...RAW_HUB,
  id: 'agent-1',
  name: 'Garage',
  hostname: 'garage.local',
  isHub: false,
  processes: [{ ...RAW_PROCESS, pid: 7, name: 'detection', state: 'crashed' }],
}

export const RAW_DIRECTORY = {
  complete: true,
  nodes: [
    { id: 'hub', name: 'Hub', isHub: true, isOnline: true },
    { id: 'agent-1', name: 'Garage', isHub: false, isOnline: true },
    { id: 'agent-2', name: 'Attic', isHub: false, isOnline: false },
  ],
}

export const RAW_STATUS = {
  runningVersion: '1.4.0',
  latestVersion: '1.5.0',
  updateAvailable: true,
  updateState: 'idle',
  pendingVersion: null,
  restartRequired: false,
  bootMode: 'managed',
  runners: {
    expected: 3,
    running: 2,
    failed: [],
    refused: [{ runnerId: 'ml', reason: 'needs 4 GB free' }],
    missing: [],
    pending: [],
  },
}

export const RAW_LOCATIONS = [
  {
    id: 'a',
    displayName: 'Fast disk',
    mode: 'active',
    capacity: { totalBytes: 1_000, availableBytes: 500 },
  },
  {
    id: 'b',
    displayName: 'Archive',
    mode: 'active',
    capacity: { totalBytes: 1_000, availableBytes: 100 },
  },
  {
    id: 'c',
    displayName: 'Cold',
    mode: 'active',
    capacity: { totalBytes: 1_000, availableBytes: 20 },
  },
  { id: 'd', displayName: 'Unmeasured', mode: 'readonly', capacity: null },
  {
    id: 'e',
    displayName: 'Off',
    mode: 'disabled',
    capacity: { totalBytes: 1_000, availableBytes: 1 },
  },
]
