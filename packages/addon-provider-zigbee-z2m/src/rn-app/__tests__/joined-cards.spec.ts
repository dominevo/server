import { describe, expect, it } from 'vitest'
import type { MeshJoinEvent, MeshNode } from '@dominevo/types'
import { joinedCards, renameReady } from '../mesh-model.js'

function node(nodeKey: string, label: string): MeshNode {
  return {
    deviceId: 7,
    nodeKey,
    label,
    transport: 'zigbee',
    role: 'end-device',
    power: 'battery',
    online: true,
    rssi: null,
    lqi: null,
    lastReadAt: null,
  }
}

function event(nodeKey: string, stage: MeshJoinEvent['stage'], at: number): MeshJoinEvent {
  return { nodeKey, label: nodeKey, stage, at }
}

describe('joinedCards', () => {
  it('is one card per node of this window, newest first, on its latest step', () => {
    const cards = joinedCards(
      [
        event('0xa', 'announced', 1),
        event('0xb', 'announced', 2),
        event('0xa', 'interviewing', 3),
        event('0xa', 'ready', 4),
      ],
      [node('0xa', 'Door')],
    )
    expect(cards.map((c) => [c.nodeKey, c.stage])).toEqual([
      ['0xa', 'ready'],
      ['0xb', 'announced'],
    ])
    expect(cards[0]?.node?.label).toBe('Door')
    // a node the topology has not listed yet keeps a card with nothing to rename
    expect(cards[1]?.node).toBeNull()
  })

  it('drops a node that left again and says nothing when no window ran', () => {
    expect(joinedCards([event('0xa', 'ready', 1), event('0xa', 'left', 2)], [])).toEqual([])
    expect(joinedCards(undefined, [node('0xa', 'Door')])).toEqual([])
  })

  it('a node that was not announced in this window is not a card', () => {
    expect(
      joinedCards([event('0xa', 'ready', 1)], [node('0xa', 'Door'), node('0xz', 'Old')]).map(
        (c) => c.nodeKey,
      ),
    ).toEqual(['0xa'])
  })
})

describe('renameReady', () => {
  it('needs a typed name that differs from the current one', () => {
    expect(renameReady('', 'Door')).toBe(false)
    expect(renameReady('  ', 'Door')).toBe(false)
    expect(renameReady(' Door ', 'Door')).toBe(false)
    expect(renameReady('Front door', 'Door')).toBe(true)
  })
})
