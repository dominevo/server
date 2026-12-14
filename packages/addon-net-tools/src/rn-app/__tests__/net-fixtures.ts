import {
  HostSchema,
  KnownHostSchema,
  type NetHostRow,
  type NetKnownHostRow,
} from '../net-schemas.js'

/** A host as the hub answers it; a marker field proves a loose edit keeps what the app does not know. */
export function hostFixture(over: Readonly<Record<string, unknown>> = {}): NetHostRow {
  return HostSchema.parse({
    id: 'h1',
    ownerUserId: 'u1',
    label: 'Router',
    address: '192.0.2.10',
    system: 'linux',
    group: null,
    tags: ['lab'],
    reachNodeId: 'hub',
    macAddress: 'aa:bb:cc:dd:ee:ff',
    identityId: 'i1',
    managedIntegrationId: 'integration-7',
    terminal: {
      ssh: true,
      mosh: false,
      telnet: false,
      port: 22,
      backspaceAsCtrlH: false,
      startupSnippet: 'echo hi',
      agentForwarding: true,
      jumpHostId: null,
      proxy: null,
      env: [{ name: 'LANG', value: 'C' }],
      charset: 'utf-8',
      theme: 'dark',
      futureTerminalSetting: 'kept',
    },
    shares: [
      {
        id: 's1',
        protocol: 'sftp',
        name: 'files',
        label: null,
        startPath: '/',
        port: null,
        identityId: null,
        readOnly: false,
      },
    ],
    createdAt: 1,
    updatedAt: 2,
    ...over,
  })
}

export function knownFixture(over: Readonly<Record<string, unknown>> = {}): NetKnownHostRow {
  return KnownHostSchema.parse({
    hostId: 'h1',
    ownerUserId: 'u1',
    address: '192.0.2.10',
    port: 22,
    hostKey: { keyType: 'ssh-ed25519', sha256: 'SHA256:abcdefghijklmnopqrstuvwxyz0123456789' },
    pinnedAt: 5,
    ...over,
  })
}
