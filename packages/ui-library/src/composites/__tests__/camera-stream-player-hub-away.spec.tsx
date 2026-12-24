/**
 * A live player whose hub is unreachable. Its offer is a command, and the SDK
 * refuses a command it could not send within 5 s (D1248), so an outage turns
 * into a run of quick failures. They say nothing about the camera: they must
 * not use up the reconnect budget, and the returning socket ends the wait.
 */
import { act, render } from '@testing-library/react'
import { createSystem, HubNotConnectedError, type System } from '@dominevo/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SystemProvider } from '../../contexts/system-context'
import { CameraStreamPlayer, type CameraStreamPlayerProps } from '../camera-stream-player'
import { RECONNECT_POLICY, type ReconnectAction } from '../reconnect-schedule'

type ConnectionListener = Parameters<System['subscribeConnectionEvents']>[0]

/** The parts of a peer connection a connect touches before the hub answers. */
class IdlePeerConnection {
  iceConnectionState = 'new'
  connectionState = 'new'
  signalingState = 'stable'
  localDescription: { type: string; sdp: string } | null = null
  addTransceiver = vi.fn()
  createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'v=0' }))
  setLocalDescription = vi.fn(async (offer: { type: string; sdp: string }) => {
    this.localDescription = offer
  })
  close = vi.fn()
}

/** What the SDK takes to refuse a command it could not send. */
const SEND_LIMIT_MS = 5_000
/** Longer than any wait between two attempts, plus the refusal itself. */
const ONE_ROUND_MS = RECONNECT_POLICY.maxDelayMs * 1.2 + SEND_LIMIT_MS

let system: System
let listeners: Set<ConnectionListener>

function refusedByTheSdk(): Promise<never> {
  return new Promise((_resolve, reject) => {
    setTimeout(() => reject(new HubNotConnectedError()), SEND_LIMIT_MS)
  })
}

function neverAnswers(): Promise<never> {
  return new Promise(() => undefined)
}

async function pass(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function socketDrops(): Promise<void> {
  await act(async () => {
    for (const listener of listeners) listener('disconnected', 2)
    await vi.advanceTimersByTimeAsync(0)
  })
}

async function socketReturns(): Promise<void> {
  await act(async () => {
    for (const listener of listeners) listener('connected', 2)
    await vi.advanceTimersByTimeAsync(0)
  })
}

function player(props: Partial<CameraStreamPlayerProps>) {
  return (
    <SystemProvider system={system}>
      <CameraStreamPlayer serverUrl="http://hub.example.com" streamKey="cam" {...props} />
    </SystemProvider>
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('RTCPeerConnection', IdlePeerConnection)
  vi.stubGlobal(
    'MediaStream',
    class {
      getTracks(): never[] {
        return []
      }
    },
  )
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  listeners = new Set()
  system = createSystem({ serverUrl: 'http://hub.example.com', useWebSocket: false })
  vi.spyOn(system, 'subscribeConnectionEvents').mockImplementation((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a live player while the hub is unreachable', () => {
  it.each([
    'client-offer',
    'server-offer',
  ] as const)('never uses up its reconnect budget on offers that were not sent (%s)', async (mode) => {
    const offer = vi.fn(refusedByTheSdk)
    const actions: ReconnectAction[] = []
    render(
      player({
        onReconnectAttempt: (action) => actions.push(action),
        ...(mode === 'client-offer'
          ? { handleOffer: offer }
          : { createSession: offer, sendAnswer: async () => undefined }),
      }),
    )

    for (let round = 0; round < RECONNECT_POLICY.maxAttempts + 5; round += 1) {
      await pass(ONE_ROUND_MS)
    }

    expect(offer.mock.calls.length).toBeGreaterThan(RECONNECT_POLICY.maxAttempts)
    expect(actions.filter((action) => action.kind === 'exhausted')).toEqual([])
  })

  it('reconnects as soon as the hub socket is back, not at the next timer', async () => {
    const offer = vi.fn(refusedByTheSdk)
    render(player({ handleOffer: offer }))
    await pass(SEND_LIMIT_MS)
    const before = offer.mock.calls.length
    offer.mockImplementation(neverAnswers)

    await socketReturns()

    expect(offer).toHaveBeenCalledTimes(before + 1)
  })

  it('does not sit out the long wait when the socket came back just before the refusal', async () => {
    const offer = vi.fn(refusedByTheSdk)
    render(player({ handleOffer: offer }))
    await pass(SEND_LIMIT_MS - 1)
    await socketReturns()
    offer.mockImplementation(neverAnswers)
    const before = offer.mock.calls.length

    await pass(1 + RECONNECT_POLICY.baseDelayMs * 1.2)

    expect(offer).toHaveBeenCalledTimes(before + 1)
  })

  it('waits for the next return when the socket came back and dropped again before the refusal', async () => {
    const offer = vi.fn(refusedByTheSdk)
    render(player({ handleOffer: offer }))
    await pass(SEND_LIMIT_MS - 1)
    await socketReturns()
    await socketDrops()
    offer.mockImplementation(neverAnswers)
    const before = offer.mock.calls.length

    await pass(1 + RECONNECT_POLICY.baseDelayMs * 1.2)
    expect(offer).toHaveBeenCalledTimes(before)

    await socketReturns()
    expect(offer).toHaveBeenCalledTimes(before + 1)
  })

  it('leaves an offer already on its way alone when the socket returns', async () => {
    const offer = vi.fn(neverAnswers)
    render(player({ handleOffer: offer }))
    await pass(0)
    const before = offer.mock.calls.length

    await socketReturns()

    expect(offer).toHaveBeenCalledTimes(before)
  })

  it('a refused offer that a newer connect replaced does not restart that connect', async () => {
    const offer = vi.fn(refusedByTheSdk)
    const view = render(player({ handleOffer: offer, reconnectSignal: 0 }))
    await pass(SEND_LIMIT_MS / 2)
    offer.mockImplementation(neverAnswers)
    view.rerender(player({ handleOffer: offer, reconnectSignal: 1 }))
    await pass(0)
    const before = offer.mock.calls.length

    await pass(ONE_ROUND_MS)

    expect(offer).toHaveBeenCalledTimes(before)
  })

  it('still gives up on a camera that keeps failing while the hub answers', async () => {
    const offer = vi.fn(async (): Promise<never> => {
      throw new Error('no source')
    })
    const actions: ReconnectAction[] = []
    render(player({ handleOffer: offer, onReconnectAttempt: (action) => actions.push(action) }))

    for (let round = 0; round < RECONNECT_POLICY.maxAttempts + 5; round += 1) {
      await pass(ONE_ROUND_MS)
    }

    expect(actions.at(-1)).toEqual({ kind: 'exhausted', attempts: RECONNECT_POLICY.maxAttempts })
  })
})
