/**
 * The admin shell's boot gate — what the React tree is allowed to wait for.
 *
 * ## What the gate is for
 *
 * Nothing may query before the socket has agreed on an identity. A query that
 * lands in the window between "WS open" and "addon services registered
 * server-side" comes back empty or errored, and React Query caches that answer.
 * `System.awaitConnected()` is exactly that agreement: one `auth.me` against the
 * live client, idempotent, bounded.
 *
 * ## What the gate is NOT for
 *
 * It used to await `system.init()`, which is `awaitConnected()` PLUS
 * `SystemMirror.init()` — three whole-fleet round-trips
 * (`getAllBindings` + `getAllSnapshots` + `deviceManager.listAll`). On the
 * reference hub, 1 019 devices: `listAll` alone answers in 5.6 s against
 * `/health` at 0.18 s. That was seconds of blank splash on every boot, spent
 * filling a cache the admin tree does not read — the admin UI takes its devices
 * from React Query (`useDeviceManagerListAll`, `hooks/useDevice.ts`), and
 * `System.getDeviceInfo` / `listDeviceInfos` / `listDevices` have no admin-UI
 * consumer at all.
 *
 * So the mirror is still warmed on boot — the REPL terminal reads it, and a
 * future consumer will — but off the critical path. A mirror that fails is a
 * cold cache, not a broken app, and it is not reported as a boot error: nothing
 * the operator can see is missing because of it.
 *
 * The narrowing that is NOT done here: `SystemMirror.init` keeps the FULL
 * projection. `refreshDeviceMetadata` re-seeds the same map from
 * `deviceManager.getDevice`, which has no projection parameter and always
 * answers full — a slim warm-boot would make the map heterogeneous, so
 * `sm.dump(id)` in the REPL would show `config: {}` for a device that had not
 * changed and the real config for one that had. Deferring the whole warm-boot
 * beats shrinking one of its three legs, and it changes no shape.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

/** The connection transitions the SDK reports; the gate only acts on `connected`. */
export type BootGateConnectionState = 'connected' | 'disconnected' | 'connecting'

/**
 * The `System` entry points the gate uses. A structural subset, so a test
 * supplies the two functions and nothing else.
 */
export interface BootGateSystem {
  /** Transport probe — `auth.me`. This is what the gate waits for. */
  awaitConnected(timeoutMs?: number): Promise<void>
  /** Device-mirror warm-boot. Started, never awaited. */
  init(timeoutMs?: number): Promise<void>
  /**
   * Transport transitions. A socket that opens again is the cue to probe again:
   * the boot probe failed once, and nothing else clears its banner.
   */
  subscribeConnectionEvents(cb: (state: BootGateConnectionState) => void): () => void
}

/** Presence is all the gate reads; the shape is the auth context's user. */
export interface BootGatePrincipal {
  readonly username: string
}

export interface BootGateState {
  /** True once children may mount. */
  readonly bootReady: boolean
  /**
   * Probe failure text for the non-blocking banner, or `null` — also `null`
   * once the operator dismissed THAT failure, or once a probe succeeded again.
   */
  readonly bootError: string | null
  /** Hide the current failure. A later failure is a new one and shows again. */
  readonly dismissBootError: () => void
}

/** One probe failure. `seq` makes two failures with the same text distinct. */
interface BootFailure {
  readonly seq: number
  readonly message: string
}

/** tRPC surfaces the auth outcome as `error.data.code`. */
interface TrpcErrorLike {
  readonly data?: { readonly code?: string }
}

function errorCodeOf(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined
  const { data } = err as TrpcErrorLike
  return data?.code
}

function isAuthFailure(err: unknown, message: string): boolean {
  const code = errorCodeOf(err)
  if (code === 'UNAUTHORIZED' || code === 'FORBIDDEN') return true
  return /UNAUTHORIZED|FORBIDDEN/.test(message)
}

/**
 * Gate the tree on the transport probe. Re-arms whenever `system` changes (a
 * fresh `System` is built on auth-user change). Watchdog reconnect calls
 * `System.reconnect()` on the same instance so this effect does not re-arm
 * and open dialogs are not torn down by BootSplash.
 */
export function useBootGate(
  system: BootGateSystem,
  user: BootGatePrincipal | null,
  logout: () => void,
  /**
   * Refresh the session and re-handshake the socket; `true` = alive, probe
   * again. Without it (or when it returns `false`) an auth failure logs out.
   */
  recover?: () => Promise<boolean>,
): BootGateState {
  const [bootReady, setBootReady] = useState(false)
  const [failure, setFailure] = useState<BootFailure | null>(null)
  const [dismissedSeq, setDismissedSeq] = useState(0)
  const failureSeq = useRef(0)

  useEffect(() => {
    setBootReady(false)
    setFailure(null)
    if (!user) {
      // No authenticated user → the unprotected routes (login, access-denied)
      // must render. There is no session to probe.
      setBootReady(true)
      return undefined
    }
    let cancelled = false
    // True from the moment a probe starts until it settles for good (a refresh
    // retry stays in flight). A connection event during that window is the same
    // handshake the probe is already waiting on.
    let probing = false

    // Warm the device mirror alongside the probe, never in front of it.
    // `System.init` awaits `awaitConnected` internally, so this does not race
    // the handshake; the rejection is absorbed because no rendered surface
    // reads the mirror.
    void system.init().catch(() => undefined)

    const probe = (mayRecover: boolean): void => {
      probing = true
      system.awaitConnected().then(
        () => {
          probing = false
          if (cancelled) return
          setFailure(null)
          setBootReady(true)
        },
        (err: unknown) => {
          if (cancelled) return
          const msg = err instanceof Error ? err.message : String(err)
          // UNAUTHORIZED is not yet a sign-out: a socket handshaken with a
          // stale token fails the same way as a revoked session. Refresh once
          // and probe again; only a refused refresh (or no recovery) logs out.
          if (isAuthFailure(err, msg)) {
            if (mayRecover && recover !== undefined) {
              recover().then(
                (alive) => {
                  if (cancelled) return
                  if (alive) {
                    probe(false)
                    return
                  }
                  console.warn('[boot-gate] logout: probe UNAUTHORIZED and the refresh was refused')
                  logout()
                },
                () => {
                  if (cancelled) return
                  console.warn('[boot-gate] logout: probe UNAUTHORIZED and recovery failed')
                  logout()
                },
              )
              return
            }
            console.warn('[boot-gate] logout: probe UNAUTHORIZED after a successful refresh', msg)
            logout()
            return
          }
          // Other (e.g. transient network) failures: surface but still unblock
          // the tree — the route-level loading states keep retrying.
          probing = false
          failureSeq.current += 1
          setFailure({ seq: failureSeq.current, message: msg })
          setBootReady(true)
        },
      )
    }
    probe(true)

    // The socket handshakes again (the watchdog reconnects the SAME `system`,
    // so this effect does not re-arm): probe again, which clears the banner on
    // success and raises a new one on a failure. No timer — the SDK says when.
    const unsubscribe = system.subscribeConnectionEvents((state) => {
      if (state === 'connected' && !probing && !cancelled) probe(true)
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [system, user, logout, recover])

  const dismissBootError = useCallback((): void => {
    if (failure !== null) setDismissedSeq(failure.seq)
  }, [failure])

  const bootError = failure !== null && failure.seq !== dismissedSeq ? failure.message : null
  return { bootReady, bootError, dismissBootError }
}
