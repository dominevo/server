/**
 * How the shared network page of an addon talks to its addon: the `addons.custom` tRPC call with
 * the answers parsed against the schemas of `@dominevo/types`, and the snapshot hook that polls
 * while something is moving (a scan or an open join window) and idles otherwise.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import {
  MeshJoinStateSchema,
  MeshNodeDiagnosticsSchema,
  MeshPageNetworkSchema,
  MeshPageSnapshotSchema,
  MeshPageRemoveNodeResultSchema,
  MeshRenameNodeResultSchema,
  MeshScanStateSchema,
  type MeshJoinState,
  type MeshNodeDiagnostics,
  type MeshPageJoinRequest,
  type MeshPageNetwork,
  type MeshPageSnapshot,
  type MeshRemoveNodeResult,
  type MeshRenameNodeResult,
  type MeshScanState,
} from '@dominevo/types'

/** The one tRPC call the page makes. A structural type: the hub's client and a spec's fake both fit. */
export interface MeshPageTrpc {
  readonly addons: {
    readonly custom: {
      mutate(input: { addonId: string; action: string; input?: unknown }): Promise<unknown>
    }
  }
}

const NetworksAnswerSchema = z.object({ networks: z.array(MeshPageNetworkSchema) })
const ScanStartAnswerSchema = z.object({ scan: MeshScanStateSchema })

/** A custom action answered something the page's schema refuses: an error, never a silent empty. */
export async function callMeshAction<S extends z.ZodType>(
  trpc: MeshPageTrpc,
  addonId: string,
  action: string,
  input: unknown,
  schema: S,
): Promise<z.infer<S>> {
  const raw = await trpc.addons.custom.mutate({ addonId, action, input })
  return schema.parse(raw)
}

/** The typed calls of one addon's page. */
export interface MeshPageApi {
  readonly networks: () => Promise<readonly MeshPageNetwork[]>
  readonly snapshot: (networkId: string) => Promise<MeshPageSnapshot>
  /** Starts a scan and returns at once; the snapshot says when it is done. */
  readonly scanStart: (networkId: string) => Promise<MeshScanState>
  readonly diagnostics: (networkId: string, nodeKey: string) => Promise<MeshNodeDiagnostics>
  readonly openJoin: (networkId: string, request: MeshPageJoinRequest) => Promise<MeshJoinState>
  readonly removeNode: (
    networkId: string,
    nodeKey: string,
    options: { readonly force: boolean; readonly block: boolean },
  ) => Promise<MeshRemoveNodeResult>
  readonly renameNode: (
    networkId: string,
    nodeKey: string,
    name: string,
    alsoExternal: boolean,
  ) => Promise<MeshRenameNodeResult>
}

export function meshPageApi(trpc: MeshPageTrpc, addonId: string): MeshPageApi {
  const call = <S extends z.ZodType>(action: string, input: unknown, schema: S) =>
    callMeshAction(trpc, addonId, action, input, schema)
  return {
    networks: async () => (await call('meshNetworks', {}, NetworksAnswerSchema)).networks,
    snapshot: (networkId) => call('meshSnapshot', { networkId }, MeshPageSnapshotSchema),
    scanStart: async (networkId) =>
      (await call('meshScanStart', { networkId }, ScanStartAnswerSchema)).scan,
    diagnostics: (networkId, nodeKey) =>
      call('meshNodeDiagnostics', { networkId, nodeKey }, MeshNodeDiagnosticsSchema),
    openJoin: (networkId, request) =>
      call('meshOpenJoin', { networkId, ...request }, MeshJoinStateSchema),
    removeNode: (networkId, nodeKey, options) =>
      call('meshRemoveNode', { networkId, nodeKey, ...options }, MeshPageRemoveNodeResultSchema),
    renameNode: (networkId, nodeKey, name, alsoExternal) =>
      call(
        'meshRenameNode',
        { networkId, nodeKey, name, alsoExternal },
        MeshRenameNodeResultSchema,
      ),
  }
}

export const MESH_POLL_BUSY_MS = 2_000
export const MESH_POLL_IDLE_MS = 20_000

export interface MeshSnapshotState {
  /** `undefined` until the first answer: not-yet-known is not "empty". */
  readonly snapshot: MeshPageSnapshot | undefined
  readonly error: string | null
  /** Server clock minus browser clock (ms), so a countdown follows the server's `closesAt`. */
  readonly clockOffsetMs: number
  readonly reload: () => void
}

/** Polls one network's snapshot; fast while a scan runs or a join window is open. */
export function useMeshSnapshot(api: MeshPageApi, networkId: string | null): MeshSnapshotState {
  const [snapshot, setSnapshot] = useState<MeshPageSnapshot | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [offset, setOffset] = useState(0)
  const [nonce, setNonce] = useState(0)
  const latest = useRef(0)

  useEffect(() => {
    if (networkId === null) return
    const ticket = ++latest.current
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = (): void => {
      api.snapshot(networkId).then(
        (answer) => {
          if (latest.current !== ticket) return
          setSnapshot(answer)
          setError(null)
          setOffset(answer.serverNow - Date.now())
          const busy = answer.scan.running || answer.join.open
          timer = setTimeout(run, busy ? MESH_POLL_BUSY_MS : MESH_POLL_IDLE_MS)
        },
        (err: unknown) => {
          if (latest.current !== ticket) return
          setError(err instanceof Error ? err.message : String(err))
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
