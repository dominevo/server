/** An invented house as the hub tells an administrator of it: the summary, the nodes, the recordings. */
import type { ClusterSummary, RecordingSummary, SystemSummary } from '@dominevo/types'

type Ok<T> = Extract<T, { readonly status: 'ok' }>

const HOUR = 3_600_000
const TB = 1024 ** 4
const fresh = { checkedAt: 1, freshUntil: 2 }

const part = (count: number, state: 'fine' | 'attention' = 'attention') => ({
  state,
  count,
  unread: 0,
  worst: [],
})

export const systemSummary = (): Ok<SystemSummary> => ({
  status: 'ok',
  ...fresh,
  batteries: part(7),
  consumables: part(4),
  offline: part(3),
  nodesDown: part(1),
  updates: part(2),
  storage: {
    state: 'unknown',
    count: null,
    unread: null,
    worst: [],
    class: null,
    usedPercent: null,
    freeBytes: null,
  },
})

/** Every part known and fine. */
export const systemFine = (): Ok<SystemSummary> => ({
  status: 'ok',
  ...fresh,
  batteries: part(0, 'fine'),
  consumables: part(0, 'fine'),
  offline: part(0, 'fine'),
  nodesDown: part(0, 'fine'),
  updates: part(0, 'fine'),
  storage: { ...part(0, 'fine'), class: 'recordings', usedPercent: 41, freeBytes: 2 * TB },
})

const node = (name: string, cpu: number, ram: number) => ({
  nodeId: name.toLowerCase(),
  name,
  isHub: name === 'Hub',
  online: true,
  downSince: null,
  cpuPercent: cpu,
  cpuState: cpu > 80 ? ('attention' as const) : ('fine' as const),
  memoryPercent: ram,
  memoryState: 'fine' as const,
})

export const clusterSummary = (now: number): Ok<ClusterSummary> => ({
  status: 'ok',
  ...fresh,
  nodes: {
    state: 'read',
    total: 4,
    online: 3,
    complete: true,
    rows: [
      node('Hub', 34, 61),
      node('Study', 86, 48),
      node('Cellar', 12, 40),
      {
        ...node('Garage', 0, 0),
        online: false,
        downSince: now - 5 * HOUR,
        cpuPercent: null,
        memoryPercent: null,
        cpuState: 'unknown',
        memoryState: 'unknown',
      },
    ],
  },
  analysis: { framesPerSecond: null, camerasAnalysed: null, camerasTotal: null, unread: 0 },
  hottest: null,
})

const kept = (deviceId: number, name: string, daysKept: number) => ({
  deviceId,
  name,
  state: 'recording' as const,
  stoppedSince: null,
  daysKept,
})

export const recordingSummary = (now: number): Ok<RecordingSummary> => ({
  status: 'ok',
  ...fresh,
  cameras: {
    state: 'read',
    total: 8,
    recording: 7,
    stopped: 1,
    waiting: 0,
    unread: 0,
    rows: [
      {
        deviceId: 41,
        name: 'Garden',
        state: 'stopped',
        stoppedSince: now - 2 * HOUR,
        daysKept: null,
      },
      kept(42, 'Entrance', 14),
      kept(43, 'Gate', 14),
      kept(44, 'Garage', 12),
      kept(45, 'Porch', 12),
      kept(46, 'Yard', 9),
      kept(47, 'Stairs', 9),
      kept(48, 'Cellar', 7),
    ],
  },
  storage: {
    state: 'read',
    classes: [
      {
        class: 'recordings',
        name: 'Footage',
        state: 'fine',
        usedPercent: 68,
        usedBytes: 2.6 * TB,
        freeBytes: 1.2 * TB,
        totalBytes: 3.8 * TB,
        heldBytes: null,
        unread: 0,
      },
      {
        class: 'recordingsLow',
        name: 'Small footage',
        state: 'attention',
        usedPercent: 91,
        usedBytes: 0.9 * TB,
        freeBytes: 0.1 * TB,
        totalBytes: TB,
        heldBytes: null,
        unread: 0,
      },
      {
        class: 'eventMedia',
        name: 'Event pictures',
        state: 'unknown',
        usedPercent: null,
        usedBytes: null,
        freeBytes: null,
        totalBytes: null,
        heldBytes: null,
        unread: 1,
      },
    ],
    class: 'recordings',
    usedPercent: 68,
    freeBytes: 1.2 * TB,
    estimatedDays: null,
  },
})
