/**
 * The Net tools addon page (`/addon/net-tools`, planning#966): the hosts list,
 * a host whose key is confirmed (files listed), one whose key is not confirmed
 * yet (the confirm dialog) and one whose key CHANGED (the hard stop).
 * Documentation addresses only.
 */
import { defineFixtures } from './_define'

const T0 = Date.UTC(2026, 11, 1, 9, 0)
const DAY = 86_400_000

const TERMINAL = {
  ssh: true,
  mosh: false,
  telnet: false,
  port: 22,
  backspaceAsCtrlH: false,
  startupSnippet: null,
  agentForwarding: false,
  jumpHostId: null,
  proxy: null,
  env: [],
  charset: 'utf-8',
  theme: 'app-default',
}

function share(id: string, name: string, readOnly = false) {
  return {
    id,
    kind: 'sftp',
    name,
    label: null,
    startPath: '',
    port: null,
    identityId: null,
    readOnly,
  }
}

function host(id: string, label: string, address: string, system: string, shares: unknown[]) {
  return {
    id,
    label,
    address,
    system,
    group: null,
    tags: [],
    reachNodeId: 'hub',
    macAddress: null,
    identityId: 'id-admin',
    managedIntegrationId: null,
    terminal: TERMINAL,
    shares,
    createdAt: T0,
    updatedAt: T0,
  }
}

const HOSTS = [
  host('nas', 'Office NAS', 'nas.example.com', 'nas', [
    share('share', 'share'),
    share('media', 'media', true),
  ]),
  host('build', 'build-01', 'build-01.example.com', 'linux', [share('home', 'home')]),
  host('router', 'router', '192.0.2.1', 'network', [share('cfg', 'config')]),
  host('printer', 'printer', '192.0.2.21', 'printer', []),
]

const KEY_A = {
  keyType: 'ssh-ed25519',
  sha256: 'SHA256:k7Fq2mW9pXnM2qJt7LcR9vY3uF5gE8iOa1VrDhKoMnE',
}
const KEY_B = {
  keyType: 'ssh-ed25519',
  sha256: 'SHA256:Zb4kH6seW0pXnM2qJt7LcR9vY3uF5gE8iOa1VrDhKs0',
}
const KEY_C = {
  keyType: 'ssh-ed25519',
  sha256: 'SHA256:P1wGx8RdN4aVq6TzC0mLs3YhJ7bUe5fK2oIiXnEjMtA',
}

const KNOWN = [
  { hostId: 'nas', address: 'nas.example.com', port: 22, hostKey: KEY_A, pinnedAt: T0 },
  { hostId: 'router', address: '192.0.2.1', port: 22, hostKey: KEY_B, pinnedAt: T0 - 60 * DAY },
]

const ENTRIES = [
  {
    name: 'archive',
    kind: 'folder',
    size: null,
    modifiedAt: T0 + 2 * DAY,
    permissions: 'rwxr-xr-x',
  },
  { name: 'configs', kind: 'folder', size: null, modifiedAt: T0 + 8 * DAY },
  { name: 'db-dumps', kind: 'folder', size: null, modifiedAt: T0 + 9 * DAY },
  { name: 'backup-2026-12-09.tar.gz', kind: 'file', size: 1_932_735_283, modifiedAt: T0 + 8 * DAY },
  { name: 'budget.xlsx', kind: 'file', size: 90_112, modifiedAt: T0 - DAY },
  { name: 'floor-plan.pdf', kind: 'file', size: 2_516_582, modifiedAt: T0 + DAY },
  { name: 'kickoff-notes.txt', kind: 'file', size: 4096, modifiedAt: T0 - 10 * DAY },
  { name: 'README.md', kind: 'file', size: 2048, modifiedAt: T0 - 13 * DAY },
]

function hostIdOf(input: unknown): string {
  if (typeof input === 'object' && input !== null && 'hostId' in input) {
    return String(input.hostId)
  }
  return ''
}

export default defineFixtures({
  area: 'net-tools',
  description: 'Net tools addon: hosts, files of a share, key confirm and the changed-key stop',
  handlers: {
    'netHosts.listHosts': HOSTS,
    'netHosts.listKnownHosts': KNOWN,
    'netHosts.listIdentities': [
      {
        id: 'id-admin',
        label: 'nas-admin',
        username: 'admin',
        method: 'password',
        hasPassword: true,
        hasPrivateKey: false,
        hasPassphrase: false,
      },
    ],
    'mut:netFiles.list': (input: unknown) => {
      const id = hostIdOf(input)
      if (id === 'build') return { kind: 'refused', reason: 'host-key-unknown' }
      if (id === 'router') return { kind: 'refused', reason: 'host-key-changed', presented: KEY_C }
      return { kind: 'listed', path: '', entries: ENTRIES }
    },
    'mut:netHosts.checkHostKey': (input: unknown) => {
      const id = hostIdOf(input)
      if (id === 'build') return { state: 'unknown', presented: KEY_C }
      if (id === 'router') return { state: 'changed', pinned: KNOWN[1], presented: KEY_C }
      return { state: 'pinned', pinned: KNOWN[0] }
    },
    'mut:netHosts.testConnection': (input: unknown) => {
      const id = hostIdOf(input)
      const reach = {
        step: 'reach',
        outcome: 'ok',
        reason: null,
        detail: null,
        latencyMs: 3,
        hostKey: null,
      }
      if (id === 'router')
        return {
          steps: [
            reach,
            {
              step: 'host-key',
              outcome: 'failed',
              reason: 'host-key-changed',
              detail: null,
              latencyMs: null,
              hostKey: KEY_C,
            },
            {
              step: 'sign-in',
              outcome: 'skipped',
              reason: 'host-key-changed',
              detail: null,
              latencyMs: null,
              hostKey: null,
            },
          ],
        }
      return {
        steps: [
          reach,
          {
            step: 'host-key',
            outcome: 'ok',
            reason: null,
            detail: null,
            latencyMs: null,
            hostKey: KEY_A,
          },
          {
            step: 'sign-in',
            outcome: 'ok',
            reason: null,
            detail: null,
            latencyMs: null,
            hostKey: null,
          },
        ],
      }
    },
    'mut:netHosts.checkOffers': {
      offers: [
        { service: 'ssh', probe: { port: 22, open: true, latencyMs: 2 } },
        { service: 'sftp', probe: { port: 22, open: true, latencyMs: 2 } },
        { service: 'smb', probe: { port: 445, open: true, latencyMs: 3 } },
        { service: 'nfs', probe: { port: 2049, open: false, latencyMs: null } },
      ],
    },
  },
})
