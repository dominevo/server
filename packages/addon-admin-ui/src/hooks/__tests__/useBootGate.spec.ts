/**
 * The boot gate must wait for the TRANSPORT PROBE, never for the fleet.
 *
 * ## The failure this pins
 *
 * `AppShell` refused to mount a single child until `system.init()` resolved.
 * `System.init()` is `awaitConnected()` (one `auth.me`) followed by
 * `SystemMirror.init()`, which is THREE whole-fleet round-trips —
 * `getAllBindings` + `getAllSnapshots` + `listAll`. On the reference hub
 * (1 019 devices) `deviceManager.listAll` alone answers in 5.6 s, against
 * `/health` at 0.18 s. Every one of those seconds was a blank "Connecting…"
 * splash.
 *
 * The gate's own docblock says what it is FOR: queries must not fire in the
 * window between "WS open" and "addon services registered server-side". That
 * window is closed by `awaitConnected` — the `auth.me` probe — and by nothing
 * the mirror does. The mirror is a device cache, and no admin-UI component
 * reads it: the admin tree gets its devices from React Query
 * (`useDeviceManagerListAll` / `hooks/useDevice.ts`), never from
 * `System.getDeviceInfo` / `listDeviceInfos` / `listDevices`.
 *
 * So the mirror warm-boot is work the tree does not consume, on the tree's
 * critical path.
 *
 * ## What is asserted, and why it is the request shape
 *
 * Not wall clock — ordering. `init()` is handed a promise that NEVER settles,
 * and the gate is required to open anyway. A gate that still awaits the mirror
 * can only fail this. And `init()` must still be CALLED: the REPL terminal and
 * any future mirror consumer need the warm-boot to happen, just not in front
 * of the operator.
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { type BootGateSystem, useBootGate } from '../useBootGate'

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
  readonly reject: (reason: Error) => void
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined
  let reject: (reason: Error) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** A system whose socket never reports a transition. */
const NO_EVENTS: BootGateSystem['subscribeConnectionEvents'] = () => () => undefined

/** The authenticated principal the gate keys off. Only presence matters here. */
const USER: { readonly username: string } = { username: 'admin' }

describe('useBootGate', () => {
  it('opens the tree on the transport probe while the mirror warm-boot is still in flight', async () => {
    const probe = deferred<void>()
    // The mirror never finishes. A gate that awaits it can never open.
    const init = vi.fn((): Promise<void> => new Promise<void>(() => undefined))
    const system: BootGateSystem = {
      subscribeConnectionEvents: NO_EVENTS,
      awaitConnected: () => probe.promise,
      init,
    }

    const logout = vi.fn()
    const { result } = renderHook(() => useBootGate(system, USER, logout))
    expect(result.current.bootReady).toBe(false)

    await act(async () => {
      probe.resolve()
      await probe.promise
    })

    await waitFor(() => expect(result.current.bootReady).toBe(true))
    expect(result.current.bootError).toBeNull()
    // Still warmed — just not in front of the operator.
    expect(init).toHaveBeenCalledTimes(1)
  })

  it('does not gate on the mirror even when the mirror fails', async () => {
    const mirror = deferred<void>()
    const system: BootGateSystem = {
      subscribeConnectionEvents: NO_EVENTS,
      awaitConnected: () => Promise.resolve(),
      init: () => mirror.promise,
    }

    const logout = vi.fn()
    const { result } = renderHook(() => useBootGate(system, USER, logout))
    await waitFor(() => expect(result.current.bootReady).toBe(true))

    await act(async () => {
      mirror.reject(new Error('getAllBindings timed out'))
      await mirror.promise.catch(() => undefined)
    })

    // A cold mirror is a degraded cache, not a broken app: the tree stays up
    // and the banner stays silent, because nothing the operator sees reads it.
    expect(result.current.bootReady).toBe(true)
    expect(result.current.bootError).toBeNull()
  })

  it('logs out when the probe reports the session is gone', async () => {
    const logout = vi.fn()
    const unauthorized: Error & { data?: { code?: string } } = Object.assign(
      new Error('UNAUTHORIZED'),
      { data: { code: 'UNAUTHORIZED' } },
    )
    const system: BootGateSystem = {
      subscribeConnectionEvents: NO_EVENTS,
      awaitConnected: () => Promise.reject(unauthorized),
      init: vi.fn((): Promise<void> => Promise.resolve()),
    }

    renderHook(() => useBootGate(system, USER, logout))
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1))
  })

  it('one UNAUTHORIZED probe followed by a successful refresh does not log out', async () => {
    const logout = vi.fn()
    const unauthorized = Object.assign(new Error('UNAUTHORIZED'), {
      data: { code: 'UNAUTHORIZED' },
    })
    const awaitConnected = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(unauthorized)
      .mockResolvedValue(undefined)
    const system: BootGateSystem = {
      subscribeConnectionEvents: NO_EVENTS,
      awaitConnected,
      init: vi.fn((): Promise<void> => Promise.resolve()),
    }
    const recover = vi.fn((): Promise<boolean> => Promise.resolve(true))

    const { result } = renderHook(() => useBootGate(system, USER, logout, recover))
    await waitFor(() => expect(result.current.bootReady).toBe(true))
    expect(recover).toHaveBeenCalledTimes(1)
    expect(awaitConnected).toHaveBeenCalledTimes(2)
    expect(logout).not.toHaveBeenCalled()
  })

  it('logs out when the refresh is refused, and when it recovers but the probe is still UNAUTHORIZED', async () => {
    const unauthorized = Object.assign(new Error('UNAUTHORIZED'), {
      data: { code: 'UNAUTHORIZED' },
    })
    const system: BootGateSystem = {
      subscribeConnectionEvents: NO_EVENTS,
      awaitConnected: () => Promise.reject(unauthorized),
      init: vi.fn((): Promise<void> => Promise.resolve()),
    }
    const refused = vi.fn((): Promise<boolean> => Promise.resolve(false))
    const logoutA = vi.fn()
    renderHook(() => useBootGate(system, USER, logoutA, refused))
    await waitFor(() => expect(logoutA).toHaveBeenCalledTimes(1))

    const alive = vi.fn((): Promise<boolean> => Promise.resolve(true))
    const logoutB = vi.fn()
    renderHook(() => useBootGate(system, USER, logoutB, alive))
    await waitFor(() => expect(logoutB).toHaveBeenCalledTimes(1))
    expect(alive).toHaveBeenCalledTimes(1)
  })

  it('surfaces a non-auth probe failure but still unblocks the tree', async () => {
    const system: BootGateSystem = {
      subscribeConnectionEvents: NO_EVENTS,
      awaitConnected: () => Promise.reject(new Error('socket hang up')),
      init: vi.fn((): Promise<void> => Promise.resolve()),
    }

    const logout = vi.fn()
    const { result } = renderHook(() => useBootGate(system, USER, logout))
    await waitFor(() => expect(result.current.bootReady).toBe(true))
    expect(result.current.bootError).toBe('socket hang up')
  })

  it('never probes when there is no authenticated user', async () => {
    const awaitConnected = vi.fn((): Promise<void> => Promise.resolve())
    const init = vi.fn((): Promise<void> => Promise.resolve())
    const logout = vi.fn()
    const system: BootGateSystem = { awaitConnected, init, subscribeConnectionEvents: NO_EVENTS }
    const { result } = renderHook(() => useBootGate(system, null, logout))

    await waitFor(() => expect(result.current.bootReady).toBe(true))
    expect(awaitConnected).not.toHaveBeenCalled()
    expect(init).not.toHaveBeenCalled()
  })

  describe('a probe failure that is not an auth failure', () => {
    /** A system whose probe fails until `heal()`, with a driveable connection signal. */
    function flakySystem() {
      const listeners = new Set<(state: 'connected' | 'disconnected' | 'connecting') => void>()
      let healthy = false
      let failure = 'probe timed out after 15000ms'
      const awaitConnected = vi.fn(
        (): Promise<void> => (healthy ? Promise.resolve() : Promise.reject(new Error(failure))),
      )
      const system: BootGateSystem = {
        awaitConnected,
        init: () => Promise.resolve(),
        subscribeConnectionEvents: (cb) => {
          listeners.add(cb)
          return () => {
            listeners.delete(cb)
          }
        },
      }
      return {
        system,
        awaitConnected,
        heal: () => {
          healthy = true
        },
        breakWith: (message: string) => {
          healthy = false
          failure = message
        },
        emit: (state: 'connected' | 'disconnected' | 'connecting') => {
          for (const l of listeners) l(state)
        },
      }
    }

    it('clears when the connection recovers and the probe agrees', async () => {
      const f = flakySystem()
      const logout = vi.fn()
      const { result } = renderHook(() => useBootGate(f.system, USER, logout))
      await waitFor(() => expect(result.current.bootError).toBe('probe timed out after 15000ms'))

      f.heal()
      await act(async () => {
        f.emit('connected')
      })
      await waitFor(() => expect(result.current.bootError).toBeNull())
    })

    it('stays up while the connection event is followed by a probe that still fails', async () => {
      const f = flakySystem()
      const logout = vi.fn()
      const { result } = renderHook(() => useBootGate(f.system, USER, logout))
      await waitFor(() => expect(result.current.bootError).not.toBeNull())

      await act(async () => {
        f.emit('connected')
      })
      expect(result.current.bootError).toBe('probe timed out after 15000ms')
    })

    it('can be dismissed, and a later different failure shows again', async () => {
      const f = flakySystem()
      const logout = vi.fn()
      const { result } = renderHook(() => useBootGate(f.system, USER, logout))
      await waitFor(() => expect(result.current.bootError).not.toBeNull())

      act(() => result.current.dismissBootError())
      expect(result.current.bootError).toBeNull()

      f.breakWith('socket hang up')
      await act(async () => {
        f.emit('connected')
      })
      await waitFor(() => expect(result.current.bootError).toBe('socket hang up'))
    })

    it('shows again when the same failure returns after a dismissed banner recovered', async () => {
      const f = flakySystem()
      const logout = vi.fn()
      const { result } = renderHook(() => useBootGate(f.system, USER, logout))
      await waitFor(() => expect(result.current.bootError).not.toBeNull())
      act(() => result.current.dismissBootError())

      f.heal()
      await act(async () => {
        f.emit('connected')
      })
      await waitFor(() => expect(result.current.bootError).toBeNull())

      f.breakWith('probe timed out after 15000ms')
      await act(async () => {
        f.emit('connected')
      })
      await waitFor(() => expect(result.current.bootError).toBe('probe timed out after 15000ms'))
    })

    it('an auth failure on the re-probe still logs out', async () => {
      const f = flakySystem()
      const logout = vi.fn()
      const { result } = renderHook(() => useBootGate(f.system, USER, logout))
      await waitFor(() => expect(result.current.bootError).not.toBeNull())

      f.breakWith('UNAUTHORIZED')
      await act(async () => {
        f.emit('connected')
      })
      await waitFor(() => expect(logout).toHaveBeenCalledTimes(1))
    })

    it('stops listening when the gate unmounts', async () => {
      const f = flakySystem()
      const logout = vi.fn()
      const { result, unmount } = renderHook(() => useBootGate(f.system, USER, logout))
      await waitFor(() => expect(result.current.bootError).not.toBeNull())
      unmount()
      const calls = f.awaitConnected.mock.calls.length
      f.emit('connected')
      expect(f.awaitConnected.mock.calls.length).toBe(calls)
    })
  })
})
