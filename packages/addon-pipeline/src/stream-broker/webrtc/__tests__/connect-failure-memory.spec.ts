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
})
