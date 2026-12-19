import { describe, expect, it } from 'vitest'
import type { DeviceConsumer } from '@dominevo/types'
import { consumerTotals, groupConsumersByKind } from '../consumer-groups.js'

function consumer(
  id: string,
  attribution: DeviceConsumer['attribution'],
  channel: DeviceConsumer['channel'] = 'rtsp',
): DeviceConsumer {
  return { id, brokerId: '101/high', brokerRole: 'profile', channel, attribution, since: 0 }
}

describe('consumer groups', () => {
  const list: readonly DeviceConsumer[] = [
    consumer('1', { kind: 'homekit' }),
    consumer('2', { kind: 'homekit' }),
    consumer('3', { kind: 'pipeline', media: 'audio' }, 'audio'),
    consumer('4', { kind: 'jpeg-watch' }, 'watch'),
    consumer('5', { kind: 'talk', direction: 'up' }, 'talk'),
  ]

  it('groups by kind and keeps every row', () => {
    const groups = groupConsumersByKind(list)
    expect(groups.map((g) => [g.kind, g.consumers.length])).toEqual([
      ['homekit', 2],
      ['jpeg-watch', 1],
      ['talk', 1],
      ['pipeline', 1],
    ])
  })

  it('counts what it shows: audio included, talk apart from the viewers', () => {
    expect(consumerTotals(list)).toEqual({ down: 4, up: 1 })
    const shown = groupConsumersByKind(list).reduce((n, g) => n + g.consumers.length, 0)
    expect(shown).toBe(5)
  })
})
