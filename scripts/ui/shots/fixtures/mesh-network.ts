import { defineFixtures } from './_define'

const NOW = Date.parse('2026-01-15T10:00:00Z')

type Role = 'coordinator' | 'router' | 'end-device'

function node(
  nodeKey: string,
  label: string,
  role: Role,
  extra: { online?: boolean | null; lqi?: number | null } = {},
): Record<string, unknown> {
  return {
    deviceId: null,
    nodeKey,
    label,
    transport: 'zigbee',
    role,
    power: role === 'end-device' ? 'battery' : 'mains',
    online: extra.online === undefined ? true : extra.online,
    rssi: null,
    lqi: extra.lqi === undefined ? 180 : extra.lqi,
    lastReadAt: NOW,
  }
}

const NODES = [
  node('0x00', 'Coordinator', 'coordinator', { lqi: null }),
  node('0x01', 'Hall plug', 'router', { lqi: 220 }),
  node('0x02', 'Kitchen bulb', 'router', { lqi: 140 }),
  node('0x03', 'Garage repeater', 'router', { lqi: 60 }),
  node('0x04', 'Door sensor', 'end-device', { lqi: 200 }),
  node('0x05', 'Window sensor', 'end-device', { lqi: 90, online: false }),
  node('0x06', 'Garage sensor', 'end-device', { lqi: 40 }),
  node('0x07', 'Bedroom button', 'end-device', { lqi: null, online: null }),
]

const link = (from: string, to: string, lqi: number): Record<string, unknown> => ({
  from,
  to,
  kind: 'neighbor',
  lqi,
  rssi: null,
})

const SNAPSHOT = {
  topology: {
    network: { id: 'z2m-1', name: null, technology: 'zigbee', channel: 15, panId: 6754 },
    readAt: NOW,
    nodes: NODES,
    links: [
      link('0x00', '0x01', 220),
      link('0x00', '0x02', 140),
      link('0x01', '0x03', 60),
      link('0x01', '0x04', 200),
      link('0x02', '0x05', 90),
      link('0x03', '0x06', 40),
    ],
  },
  features: {
    supportsJoin: true,
    supportsRouterJoin: false,
    credentialKinds: [],
    supportsRemove: true,
    supportsForceRemove: true,
    supportsBlock: true,
    maxJoinDurationS: 254,
  },
  join: { open: false, closesAt: null, via: null, supportsRouterJoin: false },
  scan: { running: false, startedAt: null, finishedAt: NOW, result: null, error: null },
  serverNow: NOW,
}

/** The shared network page of an addon that owns its radio network (`/addon/zigbee-network`, `/addon/matter-network`). */
export default defineFixtures({
  area: 'mesh-network',
  description: 'Addon network page: header, scan, permit join, KPI row, map, node table',
  handlers: {
    'mut:addons.custom': (input: unknown) => {
      const action =
        input !== null && typeof input === 'object' && 'action' in input ? input.action : undefined
      if (action === 'meshNetworks') {
        return { networks: [{ id: 'z2m-1', name: 'Home Zigbee', connected: true }] }
      }
      if (action === 'meshSnapshot') return SNAPSHOT
      return { ok: true }
    },
  },
})
