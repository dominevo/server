/**
 * The invented house a preview is drawn from (planning#1667): where a tile is only offered, it asks
 * the hub nothing and shows what it could say. Nothing here is of the person's home. No web here:
 * this file is part of both.
 */
import type { DeviceAttention, DeviceAttentionRow } from '@dominevo/types'
import { createContext, useContext } from 'react'
import type { SystemSource, SystemTold } from '../model/system'
import type { Say } from '../widgets/say'

/** Inside it a tile draws the invented house and reads nothing. */
export const DemoContext = createContext(false)

export const useDemo = (): boolean => useContext(DemoContext)

const HOUR = 3_600_000
const TB = 1024 ** 4
const fresh = { checkedAt: 1, freshUntil: 2 }

type Word = DeviceAttentionRow['word']

const row = (
  deviceId: number,
  name: string,
  word: Word,
  value: number | null,
  since: number | null = null,
): DeviceAttentionRow => ({
  deviceId,
  name,
  place: null,
  item: null,
  word,
  level: value === null ? null : { value, unit: '%' },
  since,
})

const family = (rows: DeviceAttentionRow[], threshold: number | null) => ({
  state: 'read' as const,
  threshold,
  total: rows.length,
  unread: 0,
  rows,
})

export function demoAttention(say: Say, now: number): DeviceAttention {
  const name = (key: string): string => say(`dashboards.demo.${key}`)
  return {
    ...fresh,
    families: {
      batteries: family(
        [
          row(1, name('door'), 'low', 4),
          row(2, name('window'), 'low', 9),
          row(3, name('remote'), 'low', 12),
        ],
        20,
      ),
      consumables: family(
        [
          { ...row(4, name('purifier'), 'low', 3), item: { key: 'a', name: name('filter') } },
          { ...row(5, name('printer'), 'low', 8), item: { key: 'b', name: name('toner') } },
        ],
        null,
      ),
      offline: family([row(6, name('plug'), 'offline', null, now - 5 * HOUR)], null),
    },
  }
}

const part = (count: number) => ({ state: 'attention' as const, count, unread: 0, worst: [] })

const node = (name: string, cpu: number, ram: number) => ({
  nodeId: name,
  name,
  isHub: false,
  online: true,
  downSince: null,
  cpuPercent: cpu,
  cpuState: 'fine' as const,
  memoryPercent: ram,
  memoryState: 'fine' as const,
})

const camera = (deviceId: number, name: string, daysKept: number) => ({
  deviceId,
  name,
  state: 'recording' as const,
  stoppedSince: null,
  daysKept,
})

const held = (id: string, name: string, usedPercent: number) => ({
  class: id,
  name,
  state: 'fine' as const,
  usedPercent,
  usedBytes: null,
  freeBytes: null,
  totalBytes: null,
  heldBytes: null,
  unread: 0,
})

/** The summary alone: all the phone draws of it, where a tile is offered at the view it starts with. */
export function demoSummary(): SystemTold {
  return {
    source: 'system',
    answer: {
      status: 'ok',
      ...fresh,
      batteries: part(3),
      consumables: part(2),
      offline: part(1),
      nodesDown: { ...part(0), state: 'fine' },
      updates: part(2),
      storage: {
        ...part(0),
        state: 'fine',
        class: 'recordings',
        usedPercent: 68,
        freeBytes: 1.2 * TB,
      },
    },
  }
}

export function demoSystem(source: SystemSource, say: Say, now: number): SystemTold {
  const name = (key: string): string => say(`dashboards.demo.${key}`)
  if (source === 'system') return demoSummary()
  if (source === 'cluster') {
    return {
      source,
      answer: {
        status: 'ok',
        ...fresh,
        nodes: {
          state: 'read',
          total: 3,
          online: 3,
          complete: true,
          rows: [
            { ...node('Hub', 34, 61), isHub: true },
            node(name('study'), 52, 48),
            node(name('garage'), 12, 40),
          ],
        },
        analysis: { framesPerSecond: null, camerasAnalysed: null, camerasTotal: null, unread: 0 },
        hottest: null,
      },
    }
  }
  return {
    source,
    answer: {
      status: 'ok',
      ...fresh,
      cameras: {
        state: 'read',
        total: 3,
        recording: 2,
        stopped: 1,
        waiting: 0,
        unread: 0,
        rows: [
          {
            ...camera(1, name('garden'), 0),
            state: 'stopped',
            stoppedSince: now - 2 * HOUR,
            daysKept: null,
          },
          camera(2, name('entrance'), 14),
          camera(3, name('gate'), 14),
        ],
      },
      storage: {
        state: 'read',
        classes: [held('recordings', name('footage'), 68), held('eventMedia', name('events'), 41)],
        class: 'recordings',
        usedPercent: 68,
        freeBytes: 1.2 * TB,
        estimatedDays: null,
      },
    },
  }
}
