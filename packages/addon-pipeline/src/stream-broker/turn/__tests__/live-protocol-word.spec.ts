/**
 * The hub's word on the live protocol (planning#1368).
 *
 * Disarm: take `[]` as `hub` without asking `declared` -> "a provider that is not up yet"; set the
 * word in the catch -> "a read that fails after one that succeeded"; `hasRelay` true for any
 * address -> "STUN alone".
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { declaredTurnProviders } from '../declares-turn.js'
import {
  LIVE_PROTOCOL_READ_MAX_MS,
  LiveProtocolWord,
  type RegisteredTurnProvider,
} from '../live-protocol-word.js'
import type { TurnServerEntry } from '../turn-servers.js'

const RELAY: TurnServerEntry = {
  urls: ['stun:turn.example.com:3478', 'turns:turn.example.com:5349'],
  username: 'u',
  credential: 'c',
}
const STUN: TurnServerEntry = { urls: 'stun:stun.example.com:3478' }
const UP: RegisteredTurnProvider = { addonId: 'static-turn', isActive: true }

function rig() {
  const world = {
    registered: [UP] as readonly RegisteredTurnProvider[],
    declared: ['static-turn'] as readonly string[],
    servers: [] as readonly TurnServerEntry[],
    failing: false,
  }
  const lines: unknown[] = []
  const log = (...args: unknown[]): void => void lines.push(args)
  const servers = vi.fn(async () => {
    if (world.failing) throw new Error('no answer')
    return world.servers
  })
  const word = new LiveProtocolWord({
    registered: async () => world.registered,
    declared: async () => world.declared,
    servers,
    logger: { info: log, warn: log, debug: log },
  })
  const read = async (): Promise<string> => {
    await word.refresh()
    return word.current()
  }
  return { world, word, read, servers, lines }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('the word of the hub on the live protocol', () => {
  it('is webrtc before anything is known', () => {
    expect(rig().word.current()).toBe('webrtc')
  })

  it('is hub with no TURN provider installed, and no provider is asked', async () => {
    const { world, read, servers } = rig()
    world.registered = []
    world.declared = []
    expect(await read()).toBe('hub')
    expect(servers).not.toHaveBeenCalled()
  })

  it('is webrtc with a relay address', async () => {
    const { world, read } = rig()
    world.servers = [RELAY]
    expect(await read()).toBe('webrtc')
  })

  it('is hub with STUN alone', async () => {
    const { world, read } = rig()
    world.servers = [STUN]
    expect(await read()).toBe('hub')
  })

  it('a provider that is not up yet is not known, and counts once it is', async () => {
    const { world, read } = rig()
    world.registered = []
    expect(await read()).toBe('webrtc')
    world.registered = [UP]
    world.servers = [STUN]
    expect(await read()).toBe('hub')
    world.registered = []
    expect(await read()).toBe('hub')
    world.registered = [UP]
    world.servers = [RELAY]
    expect(await read()).toBe('webrtc')
  })

  it('a read that fails after one that succeeded changes nothing', async () => {
    const { world, read, lines } = rig()
    world.servers = [STUN]
    expect(await read()).toBe('hub')
    world.failing = true
    expect(await read()).toBe('hub')
    expect(JSON.stringify(lines)).toContain('could not be read')
  })

  it('a read that takes too long changes nothing', async () => {
    vi.useFakeTimers()
    const { world, word } = rig()
    world.servers = [STUN]
    await word.refresh()
    const slow = new LiveProtocolWord({
      registered: () => new Promise(() => {}),
      declared: async () => [],
      servers: async () => [],
      logger: { info: () => {}, warn: () => {}, debug: () => {} },
    })
    const reading = slow.refresh()
    await vi.advanceTimersByTimeAsync(LIVE_PROTOCOL_READ_MAX_MS)
    await reading
    expect(slow.current()).toBe('webrtc')
    expect(word.current()).toBe('hub')
  })

  it('the last provider switched off: hub, and it is not asked', async () => {
    const { world, read, servers } = rig()
    world.servers = [RELAY]
    expect(await read()).toBe('webrtc')
    servers.mockClear()
    world.registered = [{ addonId: 'static-turn', isActive: false }]
    expect(await read()).toBe('hub')
    expect(servers).not.toHaveBeenCalled()
  })

  it('never logs a credential', async () => {
    const { world, read, lines } = rig()
    world.servers = [{ ...RELAY, username: 'name-x', credential: 'secret-x' }]
    await read()
    world.failing = true
    await read()
    expect(JSON.stringify(lines)).not.toContain('secret-x')
    expect(JSON.stringify(lines)).not.toContain('name-x')
  })

  it('a change asked for while a read runs is read after it', async () => {
    let answer: (servers: readonly TurnServerEntry[]) => void = () => {}
    const servers = vi
      .fn<() => Promise<readonly TurnServerEntry[]>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = resolve
          }),
      )
      .mockResolvedValue([STUN])
    const word = new LiveProtocolWord({
      registered: async () => [UP],
      declared: async () => ['static-turn'],
      servers,
      logger: { info: () => {}, warn: () => {}, debug: () => {} },
    })
    const first = word.refresh()
    await vi.waitFor(() => expect(servers).toHaveBeenCalledTimes(1))
    void word.refresh()
    answer([RELAY])
    await first
    expect(word.current()).toBe('hub')
  })
})

describe('the addons that declare a TURN provider', () => {
  it('are found by either form of the declaration', () => {
    expect(
      declaredTurnProviders([
        { manifest: { id: 'a', capabilities: ['turn-provider'] } },
        { manifest: { id: 'b', capabilities: [{ name: 'turn-provider' }] } },
        { manifest: { id: 'c', capabilities: [{ name: 'network-access' }] } },
        { manifest: { id: 'd' } },
      ]),
    ).toEqual(['a', 'b'])
  })
})
