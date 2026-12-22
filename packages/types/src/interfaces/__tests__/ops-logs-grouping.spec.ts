import { describe, expect, it } from 'vitest'
import { groupLogEntries, messageKey } from '../ops-logs.js'

const at = (s: number): string => new Date(Date.UTC(2026, 9, 30, 12, 0, s)).toISOString()

describe('ops log grouping', () => {
  it('folds ids and numbers so repeats group, and sorts severity first', () => {
    expect(messageKey('track 08mfhfsja4 lag 120ms')).toBe(messageKey('track mypy33mg2r lag 5ms'))
    expect(messageKey('getDeviceStatusAggregate failed')).toBe('getDeviceStatusAggregate failed')
    const groups = groupLogEntries([
      { timestamp: at(1), level: 'info', message: 'lag 1ms' },
      { timestamp: at(2), level: 'info', message: 'lag 22ms' },
      { timestamp: at(3), level: 'error', message: 'boom' },
    ])
    expect(groups.map((g) => [g.level, g.count])).toEqual([
      ['error', 1],
      ['info', 2],
    ])
  })

  it('keeps one group per device and reports the span of a group', () => {
    const groups = groupLogEntries([
      { timestamp: at(1), level: 'warn', message: 'stall', tags: { deviceId: '1' } },
      { timestamp: at(9), level: 'warn', message: 'stall', tags: { deviceId: '1' } },
      { timestamp: at(5), level: 'warn', message: 'stall', tags: { deviceId: '2' } },
    ])
    expect(groups).toHaveLength(2)
    expect(groups.find((g) => g.deviceId === '1')).toMatchObject({
      count: 2,
      firstAt: at(1),
      lastAt: at(9),
    })
  })
})
