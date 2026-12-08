import { describe, expect, it } from 'vitest'
import { ConnectFailureMemory } from '../connect-diagnosis.js'

const failure = { cause: 'remote-no-turn', position: 'remote' } as const

describe('ConnectFailureMemory', () => {
  it('answers within the TTL', () => {
    let now = 1_000
    const memory = new ConnectFailureMemory(5 * 60_000, 8, () => now)
    memory.remember('s1', failure)
    now += 60_000
    expect(memory.read('s1')).toEqual(failure)
  })

  it('expires on read: past the TTL the answer is absent without any sweep', () => {
    let now = 1_000
    const memory = new ConnectFailureMemory(5 * 60_000, 8, () => now)
    memory.remember('s1', failure)
    now += 5 * 60_000 + 1
    expect(memory.read('s1')).toBeNull()
  })

  it('forgets a session id that is offered again', () => {
    const memory = new ConnectFailureMemory(60_000, 8)
    memory.remember('s1', failure)
    memory.forget('s1')
    expect(memory.read('s1')).toBeNull()
  })

  it('stays bounded, dropping the oldest', () => {
    const memory = new ConnectFailureMemory(60_000, 2)
    memory.remember('a', failure)
    memory.remember('b', failure)
    memory.remember('c', failure)
    expect(memory.read('a')).toBeNull()
    expect(memory.read('c')).toEqual(failure)
  })
  it('lists what is kept, newest first, with the camera and when, and drops what expired', () => {
    let now = 1_000
    const memory = new ConnectFailureMemory(60_000, 8, () => now)
    memory.remember('old', { cause: 'udp-blocked', position: 'unknown' }, 3)
    now += 50_000
    memory.remember('a', failure, 7)
    now += 5_000
    memory.remember('b', { cause: 'lan-udp-blocked', position: 'lan' }, null)
    expect(memory.listRecent()).toEqual([
      { deviceId: null, cause: 'lan-udp-blocked', position: 'lan', at: 56_000 },
      { deviceId: 7, cause: 'remote-no-turn', position: 'remote', at: 51_000 },
      { deviceId: 3, cause: 'udp-blocked', position: 'unknown', at: 1_000 },
    ])
    now += 6_000
    expect(memory.listRecent().map((f) => f.deviceId)).toEqual([null, 7])
  })
})
