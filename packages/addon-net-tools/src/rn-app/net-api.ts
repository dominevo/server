/**
 * net-api — the app's one way to the hub: the `net-hosts` / `net-files` caps, the session and the node
 * directory, through the kit's cap client. Every answer is parsed by `net-schemas`; a malformed answer is
 * an error, never a silent empty. Reads are hooks (`useNetRead`); writes are plain functions over the client
 * so a spec can drive them, and each one is a one-shot action the caller triggers explicitly.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCapClient } from '@dominevo/viewer-kit'
import { makeNetActions, type NetActions } from './net-actions.js'
import { errorText } from './net-model.js'
import {
  BrowsableListSchema,
  HostListSchema,
  IdentityListSchema,
  KnownHostListSchema,
  MeSchema,
  NodeDirectorySchema,
  ProtocolListSchema,
  HeldShellListSchema,
  TransferListSchema,
  type NetBrowsableHostRow,
  type NetHostRow,
  type NetIdentityRow,
  type NetKnownHostRow,
  type NetMe,
  type NetNodeDirectory,
  type NetShareProtocol,
  type NetHeldShell,
  type NetTransferJobRow,
} from './net-schemas.js'

export interface NetData<T> {
  /** `undefined` until the first answer: not-yet-known is never "empty". */
  readonly data: T | undefined
  readonly error: string | null
  readonly loading: boolean
  readonly reload: () => void
}

/**
 * One read as state. `key === null` means "not ready to ask": nothing is fetched. An answer that arrives
 * after the key changed is dropped.
 */
export function useNetRead<T>(key: string | null, load: () => Promise<T>): NetData<T> {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(key !== null)
  const [nonce, setNonce] = useState(0)
  const latest = useRef(0)
  const loader = useRef(load)
  loader.current = load

  useEffect(() => {
    if (key === null) {
      setData(undefined)
      setLoading(false)
      return
    }
    const ticket = ++latest.current
    setLoading(true)
    loader.current().then(
      (answer) => {
        if (latest.current !== ticket) return
        setData(answer)
        setError(null)
        setLoading(false)
      },
      (err: unknown) => {
        if (latest.current !== ticket) return
        setError(errorText(err))
        setLoading(false)
      },
    )
    return () => {
      latest.current++
    }
  }, [key, nonce])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  return { data, error, loading, reload }
}

const NO_INPUT = {}

export function useNetMe(): NetData<NetMe> {
  const client = useCapClient()
  return useNetRead('me', async () => MeSchema.parse(await client.query('auth', 'me')))
}
export function useHosts(enabled: boolean): NetData<readonly NetHostRow[]> {
  const client = useCapClient()
  return useNetRead(enabled ? 'hosts' : null, async () =>
    HostListSchema.parse(await client.query('netHosts', 'listHosts', NO_INPUT)),
  )
}
export function useKnownHosts(enabled: boolean): NetData<readonly NetKnownHostRow[]> {
  const client = useCapClient()
  return useNetRead(enabled ? 'known' : null, async () =>
    KnownHostListSchema.parse(await client.query('netHosts', 'listKnownHosts', NO_INPUT)),
  )
}
export function useIdentities(enabled: boolean): NetData<readonly NetIdentityRow[]> {
  const client = useCapClient()
  return useNetRead(enabled ? 'identities' : null, async () =>
    IdentityListSchema.parse(await client.query('netHosts', 'listIdentities', NO_INPUT)),
  )
}
/** The cheap node list (`nodes.directory`), never the whole-cluster diagram. */
export function useNodeDirectory(enabled: boolean): NetData<NetNodeDirectory> {
  const client = useCapClient()
  return useNetRead(enabled ? 'directory' : null, async () =>
    NodeDirectorySchema.parse(await client.query('nodes', 'directory')),
  )
}
/** The hosts and shares a person may browse; a refusal (no `net-tools.use`) is the read's error. */
export function useBrowsable(): NetData<readonly NetBrowsableHostRow[]> {
  const client = useCapClient()
  return useNetRead('browsable', async () =>
    BrowsableListSchema.parse(await client.query('netFiles', 'listBrowsable', NO_INPUT)),
  )
}

/** The protocols a backend on this hub serves; `undefined` until it answered, so a form never reads "none" for "not yet". */
export function useProtocols(reachNodeId?: string): NetData<readonly NetShareProtocol[]> {
  const client = useCapClient()
  // A host reached through a node is judged by what THAT node serves, not by the hub.
  return useNetRead(`protocols:${reachNodeId ?? 'hub'}`, async () => {
    const answer = ProtocolListSchema.parse(
      await client.query(
        'netFiles',
        'listProtocols',
        reachNodeId === undefined ? NO_INPUT : { reachNodeId },
      ),
    )
    // A silent node is an error with a retry, never an empty list that reads as "serves nothing".
    if (!answer.known) throw new Error(`the node ${reachNodeId ?? ''} did not answer`)
    return answer.protocols
  })
}

export type { NetActions } from './net-actions.js'

export function useNetActions(): NetActions {
  const client = useCapClient()
  return useMemo(() => makeNetActions(client), [client])
}

/** The shells the hub holds for the caller, on any device (`net-hosts.listMyShells`). */
export function useMyShells(enabled: boolean): NetData<readonly NetHeldShell[]> {
  const client = useCapClient()
  return useNetRead(enabled ? 'my-shells' : null, async () => {
    const answer = HeldShellListSchema.parse(
      await client.query('netHosts', 'listMyShells', NO_INPUT),
    )
    return answer.shells
  })
}

/** The caller's transfers, newest first (`net-files.listTransfers`); a refusal is the read's error. */
export function useTransfers(enabled: boolean): NetData<readonly NetTransferJobRow[]> {
  const client = useCapClient()
  return useNetRead(enabled ? 'transfers' : null, async () => {
    const answer = TransferListSchema.parse(
      await client.query('netFiles', 'listTransfers', NO_INPUT),
    )
    if (answer.kind === 'refused') throw new Error(answer.detail ?? answer.reason)
    return answer.jobs
  })
}
