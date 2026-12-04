/**
 * Hooks over the addon's mesh actions: the hub call from the kit's cap client, the network list, and
 * the snapshot of one network polled while something moves (a scan or an open join window).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MeshPageNetwork, MeshPageSnapshot } from '@dominevo/types'
import { useCapClient } from '@dominevo/viewer-kit'
import { meshApi, type MeshApi } from './mesh-client.js'
import { MESH_POLL_IDLE_MS, pollIntervalMs } from './mesh-model.js'

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The typed calls of the addon, over the hub client the host gives the plugin. */
export function useMeshApi(): MeshApi {
  const client = useCapClient()
  return useMemo(() => meshApi((call) => client.mutate('addons', 'custom', call)), [client])
}

export interface NetworksState {
  /** `undefined` until the first answer: not-yet-known is not "empty". */
  readonly networks: readonly MeshPageNetwork[] | undefined
  readonly error: string | null
  readonly reload: () => void
}

export function useMeshNetworks(api: MeshApi): NetworksState {
  const [networks, setNetworks] = useState<readonly MeshPageNetwork[] | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    let alive = true
    api.networks().then(
      (list) => {
        if (!alive) return
        setNetworks(list)
        setError(null)
      },
      (err: unknown) => {
        if (alive) setError(errorText(err))
      },
    )
    return () => {
      alive = false
    }
  }, [api, nonce])
  const reload = useCallback(() => setNonce((n) => n + 1), [])
  return { networks, error, reload }
}

export interface MeshSnapshotState {
  /** `undefined` until the first answer. */
  readonly snapshot: MeshPageSnapshot | undefined
  readonly error: string | null
  /** Server clock minus the phone's (ms), so a countdown follows the server's `closesAt`. */
  readonly clockOffsetMs: number
  readonly reload: () => void
}

/** Polls one network's snapshot; fast while a scan runs or a join window is open, idle otherwise. */
export function useMeshSnapshot(api: MeshApi, networkId: string): MeshSnapshotState {
  const [snapshot, setSnapshot] = useState<MeshPageSnapshot | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [offset, setOffset] = useState(0)
  const [nonce, setNonce] = useState(0)
  const latest = useRef(0)

  useEffect(() => {
    const ticket = ++latest.current
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = (): void => {
      api.snapshot(networkId).then(
        (answer) => {
          if (latest.current !== ticket) return
          setSnapshot(answer)
          setError(null)
          setOffset(answer.serverNow - Date.now())
          timer = setTimeout(run, pollIntervalMs(answer))
        },
        (err: unknown) => {
          if (latest.current !== ticket) return
          setError(errorText(err))
          timer = setTimeout(run, MESH_POLL_IDLE_MS)
        },
      )
    }
    run()
    return () => {
      latest.current++
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [api, networkId, nonce])

  // A network change must not show the previous network's answer.
  useEffect(() => {
    setSnapshot(undefined)
    setError(null)
  }, [networkId])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  return { snapshot, error, clockOffsetMs: offset, reload }
}
