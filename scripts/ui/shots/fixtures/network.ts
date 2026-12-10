/**
 * The Network page's Addresses section (`/system/network?section=addresses`):
 * one LAN address, its HTTPS counterpart (D859), the public tunnel and the
 * app link, ticked for the roles each serves. Set
 * `withTwin` to false to reproduce the page as it was before D859.
 */
import { defineFixtures } from './_define'

const LAN = 'http://192.0.2.10:4480'
const LAN_HTTPS = 'https://192.0.2.10:4443'
const TUNNEL = 'https://cams.example.com'
const APP_LINK = 'https://viewer.dominevo.app'

const ALL_ROLES = ['appConnections', 'notificationTaps', 'internal', 'publicEndpoint']

const row = (over: Record<string, unknown>) => ({
  label: 'LAN — eth0',
  baseUrl: LAN,
  kind: 'lan-ipv4',
  interfaceKind: 'lan',
  plausible: true,
  plausibleReason: '',
  priority: 0,
  detected: true,
  custom: false,
  flags: [],
  inUse: [],
  eligible: ALL_ROLES,
  ...over,
})

const withTwin = true

const rows = [
  row({
    label: 'Dominevo app link',
    baseUrl: APP_LINK,
    kind: 'app-link',
    interfaceKind: 'public',
    priority: -1,
    detected: false,
    inUse: ['notificationTaps'],
    eligible: ['notificationTaps'],
  }),
  row({ inUse: ['appConnections', 'internal'] }),
  ...(withTwin
    ? [
        row({
          label: 'LAN — eth0 (HTTPS)',
          baseUrl: LAN_HTTPS,
          priority: 0.5,
          inUse: ['appConnections'],
        }),
      ]
    : []),
  row({
    label: 'Public tunnel',
    baseUrl: TUNNEL,
    kind: 'public',
    interfaceKind: 'public',
    priority: 100,
    inUse: ['appConnections', 'publicEndpoint'],
  }),
]

const RUNTIME = {
  state: 'ready',
  verdict: 'ok',
  exitIp: '203.0.113.7',
  directIp: '198.51.100.20',
  reason: null,
  since: 1_700_000_000_000,
  lastCheckedAt: 1_700_000_000_000,
  frontPort: 41080,
  epoch: 1,
}

const ROUTE_BASE = {
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  usedBy: [],
}

/** The Egress routes section: a ready VPN, a failed proxy, a route whose node did not answer. */
const egressRoutes = [
  {
    ...ROUTE_BASE,
    id: 'r-vpn',
    name: 'Privacy VPN',
    nodeId: 'hub',
    kind: 'vpn-wireguard',
    config: {
      address: '10.5.0.2/32',
      publicKey: 'cHVibGljLWtleS1leGFtcGxl',
      endpoint: 'vpn.example.com:51820',
      dns: '192.0.2.1',
      mtu: 1420,
    },
    secretsSet: { privateKey: true, password: false },
    runtime: RUNTIME,
  },
  {
    ...ROUTE_BASE,
    id: 'r-proxy',
    name: 'Office proxy',
    nodeId: 'hub',
    kind: 'proxy',
    config: {
      scheme: 'socks5',
      host: 'proxy.example.com',
      port: 1080,
      username: 'svc',
    },
    secretsSet: { privateKey: false, password: true },
    runtime: { ...RUNTIME, state: 'failed', verdict: 'unknown', exitIp: null },
  },
  {
    ...ROUTE_BASE,
    id: 'r-garage',
    name: 'Garage line',
    nodeId: 'garage-nuc',
    kind: 'home',
    config: {},
    secretsSet: { privateKey: false, password: false },
    runtime: null,
  },
]

export default defineFixtures({
  area: 'network',
  description: 'Network addresses: LAN over http and https, public tunnel, app link',
  handlers: {
    'turnProvider.getTurnServers': [],
    'localNetwork.getAddresses': {
      rows,
      roles: {
        appConnections: {
          flagged: [],
          resolved: rows.filter((r) => r.inUse.includes('appConnections')).map((r) => r.baseUrl),
          source: 'auto',
        },
        notificationTaps: { flagged: null, resolved: APP_LINK, source: 'auto' },
        internal: { flagged: null, resolved: LAN, source: 'auto' },
        publicEndpoint: { flagged: null, resolved: TUNNEL, source: 'auto' },
      },
      declaredRoles: [
        {
          decl: {
            id: 'media-library:media',
            owner: 'media-library',
            labelKey: 'media-library:addressRole.media-library.media',
            label: 'Media playback',
            cardinality: 'many',
            default: { follow: 'connection' },
          },
          roleId: 'media-library:media',
          flagged: [LAN_HTTPS],
          resolved: [LAN_HTTPS],
          source: 'flagged',
          orphaned: false,
        },
        {
          decl: null,
          roleId: 'old-addon:stream',
          flagged: [TUNNEL],
          resolved: [TUNNEL],
          source: 'flagged',
          orphaned: true,
        },
      ],
      appLinkHub: TUNNEL,
      listenerOrigins: [LAN, LAN_HTTPS, TUNNEL],
    },
    'localNetwork.list': {
      probedAt: 1_700_000_000_000,
      interfaces: [
        {
          name: 'eth0',
          family: 'IPv4',
          address: '192.0.2.10',
          cidr: '192.0.2.10/24',
          netmask: '255.255.255.0',
          internal: false,
          mac: '02:00:00:00:00:01',
          kind: 'lan',
          preferred: true,
          plausible: true,
          plausibleReason: '',
        },
      ],
    },
    'egressRoutes.listRoutes': egressRoutes,
    'localNetwork.getAllowedAddresses': { addresses: ['192.0.2.10'] },
  },
})
