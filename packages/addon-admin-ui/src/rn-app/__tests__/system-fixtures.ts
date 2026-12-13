/** Hub answers of the System section's reads, as the wire carries them. */

export const RAW_ADDONS: readonly unknown[] = [
  {
    manifest: {
      id: 'pipeline',
      name: 'Pipeline',
      description: 'Runs detection',
      packageName: '@dominevo/addon-pipeline',
      packageVersion: '2.0.0',
    },
    process: { pid: 4242, mode: 'forked', state: 'running' },
    health: { phase: 'healthy', lastError: null },
  },
  {
    manifest: {
      id: 'auth',
      name: 'Auth',
      packageName: '@dominevo/addon-auth',
      packageVersion: '1.2.0',
      protected: true,
    },
    process: { pid: 1, mode: 'in-process', state: 'running' },
    health: { phase: 'healthy', lastError: null },
  },
  {
    manifest: {
      id: 'mqtt',
      packageDisplayName: 'MQTT broker',
      packageName: '@dominevo/addon-mqtt-broker',
      packageVersion: '0.9.0',
    },
    process: { mode: 'forked', state: 'crashed', reason: 'exit 1' },
    health: { phase: 'failed', lastError: { message: 'port 1883 in use' } },
  },
]

export const RAW_ADDON_UPDATES: readonly unknown[] = [
  {
    name: '@dominevo/addon-pipeline',
    currentVersion: '2.0.0',
    latestVersion: '2.1.0',
  },
  {
    name: '@dominevo/addon-mqtt-broker',
    currentVersion: '0.9.0',
    latestVersion: '1.0.0',
    blockedBy: ['@dominevo/server'],
  },
]

export const RAW_PLACEMENT: unknown = {
  pipeline: {
    hubVersion: '2.0.0',
    nodes: [
      {
        nodeId: 'agent-1',
        name: 'Garage',
        version: '1.9.0',
        status: 'running',
        synced: false,
      },
    ],
  },
}

export const RAW_SETTINGS_INDEX: unknown = {
  entries: [
    { addonId: 'pipeline', cap: 'pipeline-settings', scope: 'cluster' },
    { addonId: 'pipeline', cap: 'pipeline-settings', scope: 'node' },
    { addonId: 'auth', cap: 'auth-settings', scope: 'device-defaults' },
  ],
  errors: [],
}

/** Newest first, as the hub answers. */
export const RAW_LOG_PAGE: unknown = {
  entries: [
    {
      id: 'l2',
      timestamp: '2026-03-01T10:00:02.000Z',
      level: 'error',
      scope: 'pipeline',
      message: 'second line',
      tags: { addonId: 'pipeline', deviceId: 7 },
    },
    {
      id: 'l1',
      timestamp: '2026-03-01T10:00:01.000Z',
      level: 'info',
      message: 'first line',
      tags: { addonId: 'pipeline' },
    },
  ],
  nextBefore: null,
  nextAfter: null,
  scannedBytes: 10,
  done: true,
  source: 'winston-logging',
}

export const RAW_USERS: readonly unknown[] = [
  {
    id: 'u-admin',
    username: 'root',
    isAdmin: true,
    scopes: [],
    totpEnabled: true,
    hasPassword: true,
    email: null,
    displayName: 'Rita',
    disabled: false,
    breakGlass: true,
    createdAt: 1_772_000_000_000,
  },
  {
    id: 'u-viewer',
    username: 'vera',
    isAdmin: false,
    scopes: [
      {
        type: 'grants',
        items: [
          { kind: 'device', deviceId: 7 },
          { kind: 'feature', featureId: 'net-tools.use', effect: 'grant' },
        ],
      },
    ],
    totpEnabled: false,
    hasPassword: true,
    email: 'vera@example.test',
    displayName: null,
    disabled: false,
    breakGlass: false,
    createdAt: 1_772_000_000_000,
  },
  {
    id: 'u-odd',
    username: 'otto',
    isAdmin: false,
    scopes: [{ type: 'grants', items: [{ kind: 'from-the-future', what: 1 }] }],
    totpEnabled: false,
    hasPassword: false,
    email: null,
    displayName: null,
    disabled: true,
    breakGlass: false,
    createdAt: null,
  },
]

export const RAW_SESSIONS: readonly unknown[] = [
  {
    id: 's-old',
    userId: 'u-viewer',
    method: 'password',
    refreshable: true,
    createdAt: 1_000,
    lastUsedAt: 2_000,
    lastUsedFrom: '10.0.0.7',
    lastUsedClient: 'Phone',
    useCount: 3,
    expiresAt: 9_000,
    client: 'Old phone',
    ip: '10.0.0.1',
    current: false,
  },
  {
    id: 's-mine',
    userId: 'u-admin',
    method: 'passkey',
    refreshable: true,
    createdAt: 3_000,
    lastUsedAt: 5_000,
    lastUsedFrom: null,
    lastUsedClient: null,
    useCount: 1,
    expiresAt: 9_000,
    client: 'This tablet',
    ip: null,
    current: true,
  },
]

export const RAW_CATALOG: unknown = {
  entries: [
    {
      kind: 'app-root',
      id: 'net-tools',
      app: 'net-tools',
      addonId: 'net-tools',
      label: { key: 'x.netTools', fallback: 'Network tools' },
      defaultRoles: ['admin'],
    },
    {
      kind: 'feature',
      id: 'net-tools.use',
      app: 'net-tools',
      addonId: 'net-tools',
      label: { key: 'x.netToolsUse', fallback: 'Use network tools' },
      defaultRoles: ['admin'],
    },
    {
      kind: 'feature',
      id: 'net-tools.scan',
      app: 'net-tools',
      addonId: 'net-tools',
      label: { key: 'x.netToolsScan', fallback: 'Scan the network' },
      defaultRoles: ['admin', 'viewer'],
    },
  ],
}

export const RAW_ROLE_OVERRIDES: unknown = {
  viewer: { 'net-tools.scan': 'revoke' },
}
