import { describe, expect, it } from 'vitest'
import { describeErrorChain } from '../matter-error-chain.js'
import { dialPeer } from '../matter-peer-subscribe.js'
import { SUBSCRIBE_ATTEMPT_TIMEOUT_MS } from '../matter-subscription.js'

/** The peer has been unreachable for two minutes: past matter.js's 90 s default. */
const TIME_OFFLINE_MS = 120_000
const REAL_DIAL_MS = 50

class PeerUnreachableError extends Error {
  constructor() {
    super('Peer unreachable')
    this.name = 'PeerUnreachableError'
  }
}
class AbortedError extends Error {
  constructor(cause: Error) {
    super('Operation aborted', { cause })
    this.name = 'AbortedError'
  }
}

interface ConnectOptions {
  readonly abort?: AbortSignal
  readonly connectionTimeout?: number
}

/** Mirrors matter.js Peer.connect: without `kick` the timeout is reduced by timeOffline. */
async function fakeConnect(options?: ConnectOptions): Promise<void> {
  let timeout = options?.connectionTimeout ?? 90_000
  timeout -= TIME_OFFLINE_MS
  if (timeout <= 0) throw new AbortedError(new PeerUnreachableError())
  await new Promise((resolve) => setTimeout(resolve, REAL_DIAL_MS))
}

const calls: string[] = []

function nodeWith(connect: (options?: ConnectOptions) => Promise<void>): Record<string, unknown> {
  const protocolPeer = { timeOffline: TIME_OFFLINE_MS, kick: () => calls.push('kick'), connect }
  return {
    env: { get: () => ({ get: () => protocolPeer }) },
    state: { commissioning: { peerAddress: { fabricIndex: 1, nodeId: 1n } } },
  }
}

describe('dialPeer on a peer that stayed offline', () => {
  it('really dials: the per-attempt timeout plus the time offline, so the offline reduction leaves the full budget', async () => {
    const dialed = await dialPeer(
      nodeWith(fakeConnect),
      new AbortController().signal,
      () => undefined,
    )
    expect(dialed).toBe(true)
  })

  it('passes the budget with the offline time added back, and never kicks', async () => {
    let seen: ConnectOptions | undefined
    await dialPeer(
      nodeWith(async (options) => {
        seen = options
      }),
      new AbortController().signal,
      () => undefined,
    )
    expect(seen).not.toHaveProperty('kick')
    expect(calls).not.toContain('kick')
    expect(seen?.connectionTimeout).toBe(SUBSCRIBE_ATTEMPT_TIMEOUT_MS + TIME_OFFLINE_MS)
  })

  it('the old options fail at once with the real reason hidden in the cause', async () => {
    const err = await fakeConnect({ abort: new AbortController().signal }).catch((e: unknown) => e)
    expect(describeErrorChain(err)).toBe(
      'Operation aborted <- PeerUnreachableError: Peer unreachable',
    )
  })
})

describe('describeErrorChain', () => {
  it('names a lone error and a non-error value', () => {
    expect(describeErrorChain(new Error('boom'))).toBe('boom')
    expect(describeErrorChain('text')).toBe('text')
  })
})
