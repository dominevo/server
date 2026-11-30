/**
 * Everything the Addons page does about updates, for the selected node: the
 * available updates (and the ones a too-old server holds back), per-package
 * update tracking, live lifecycle-job progress, "Update all" and the
 * post-restart toast of a framework bulk update.
 */
import {
  useAddonsGetLastRestart,
  useAddonsListUpdates,
  useAddonsStartJob,
  useAddonsUpdatePackage,
} from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BlockedUpdate } from '../components/addons/addon-types'
import {
  type AddonTaskProgress,
  isTaskProgressActive,
  useAddonJobProgress,
} from '../components/addons/AddonsJobProgress'

export interface UpdateTargetNode {
  readonly id: string
  readonly isHub: boolean
}

export interface AddonUpdates {
  /** packageName to latest version, for offers the node can take. */
  readonly updateMap: ReadonlyMap<string, string>
  /** packageName to the update a too-old server holds back. */
  readonly blockedMap: ReadonlyMap<string, BlockedUpdate>
  /** Real-addon updates the node can take (framework packages are not counted). */
  readonly offerCount: number
  readonly updatingPackages: ReadonlySet<string>
  readonly updateErrors: ReadonlyMap<string, string>
  readonly dismissError: (name: string) => void
  readonly jobProgressByPackage: ReadonlyMap<string, AddonTaskProgress>
  readonly isPackageBusy: (name: string) => boolean
  readonly update: (name: string, version: string) => void
  readonly updateAll: () => Promise<void>
  readonly bulkPending: boolean
  readonly showBulkRestartToast: boolean
}

export function useAddonUpdates(node: UpdateTargetNode): AddonUpdates {
  const queryClient = useQueryClient()
  // `nodeId` keys the query, so switching nodes refetches that node's roster.
  const { data: updates } = useAddonsListUpdates({ nodeId: node.id })

  // A held update (it needs a newer server than this node runs) is not an
  // offer: no Update button, no "Update all", only the card's note.
  const updateMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const u of updates ?? []) {
      if (u.blockedBy === undefined) map.set(u.name, u.latestVersion)
    }
    return map
  }, [updates])
  const blockedMap = useMemo(() => {
    const map = new Map<string, BlockedUpdate>()
    for (const u of updates ?? []) {
      const server = u.blockedBy?.find((b) => b.kind === 'server-too-old')
      if (server !== undefined) {
        map.set(u.name, { latestVersion: u.latestVersion, requiredServer: server.required })
      }
    }
    return map
  }, [updates])
  // Framework/system packages are managed from Server management, so they never
  // count toward "Update all".
  const offerCount = useMemo(
    () => (updates ?? []).filter((u) => !u.isSystem && u.blockedBy === undefined).length,
    [updates],
  )

  // Per-package tracking, keyed by name: a single shared "updating" string was
  // clobbered by concurrent updates and the first addon's progress vanished.
  const [updatingPackages, setUpdatingPackages] = useState<ReadonlySet<string>>(() => new Set())
  const [updateErrors, setUpdateErrors] = useState<ReadonlyMap<string, string>>(() => new Map())

  const clearUpdating = useCallback((name: string): void => {
    setUpdatingPackages((prev) => {
      if (!prev.has(name)) return prev
      const next = new Set(prev)
      next.delete(name)
      return next
    })
  }, [])
  const setErrorFor = useCallback((name: string, message: string): void => {
    setUpdateErrors((prev) => new Map(prev).set(name, message))
  }, [])
  const dismissError = useCallback((name: string): void => {
    setUpdateErrors((prev) => {
      if (!prev.has(name)) return prev
      const next = new Map(prev)
      next.delete(name)
      return next
    })
  }, [])

  const updateMutation = useAddonsUpdatePackage({
    onMutate: (variables) => {
      setUpdatingPackages((prev) => new Set(prev).add(variables.name))
      dismissError(variables.name)
    },
    onSuccess: (result, variables) => {
      clearUpdating(variables.name)
      // The cap answers `{success, version, error?}` even on a tRPC success:
      // surface the wrapped error (dev-mode npm gate, registry 404, …).
      const r = result as { success: boolean; error?: string } | undefined
      if (r && r.success === false) {
        setErrorFor(
          variables.name,
          r.error ?? 'Update failed (no error message returned by server)',
        )
        return
      }
      queryClient.invalidateQueries({ queryKey: [['addons']] })
      queryClient.invalidateQueries({ queryKey: [['addons', 'listUpdates']] })
    },
    onError: (err, variables) => {
      clearUpdating(variables.name)
      setErrorFor(variables.name, err instanceof Error ? err.message : String(err))
    },
  })

  // Live per-package lifecycle-job progress: jobs are keyed by jobId upstream,
  // so concurrent updates never overwrite each other.
  const jobProgressByPackage = useAddonJobProgress()
  const prevActiveJobPackagesRef = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const active = new Set<string>()
    for (const [pkg, progress] of jobProgressByPackage) {
      if (isTaskProgressActive(progress)) active.add(pkg)
    }
    const someCompleted = [...prevActiveJobPackagesRef.current].some((pkg) => !active.has(pkg))
    prevActiveJobPackagesRef.current = active
    // A job that left the active set refreshes the roster: this is what makes
    // an engine-driven bulk update reflect on the page without a manual refresh.
    if (someCompleted) {
      queryClient.invalidateQueries({ queryKey: [['addons']] })
      queryClient.invalidateQueries({ queryKey: [['addons', 'listUpdates']] })
    }
  }, [jobProgressByPackage, queryClient])

  const startJobMutation = useAddonsStartJob()

  // Post-restart toast for a framework bulk update.
  const { data: lastRestart } = useAddonsGetLastRestart(undefined)
  const [toastShownAt, setToastShownAt] = useState<number | null>(null)
  const [showBulkRestartToast, setShowBulkRestartToast] = useState(false)
  useEffect(() => {
    if (lastRestart?.kind === 'framework-bulk-update' && lastRestart.requestedAt !== toastShownAt) {
      setToastShownAt(lastRestart.requestedAt)
      setShowBulkRestartToast(true)
      const timer = window.setTimeout(() => setShowBulkRestartToast(false), 6000)
      return () => window.clearTimeout(timer)
    }
  }, [lastRestart, toastShownAt])

  const update = useCallback(
    (name: string, version: string): void => {
      updateMutation.mutate({ name, version, nodeId: node.id })
    },
    [updateMutation, node.id],
  )

  const updateAll = useCallback(async (): Promise<void> => {
    const pending = (updates ?? []).filter((u) => !u.isSystem && u.blockedBy === undefined)
    if (pending.length === 0) return
    if (!node.isHub) {
      // The lifecycle job engine is HUB-LOCAL and ignores `nodeIds`: sending an
      // agent id applied every target to the hub while the page showed
      // agent-labelled progress. Agents converge one package at a time through
      // `updatePackage` (a packed tarball over `$agent.deploy`), serially, so
      // the agent reloads once per package and not in a parallel fan-out.
      for (const u of pending) {
        await updateMutation.mutateAsync({
          name: u.name,
          version: u.latestVersion,
          nodeId: node.id,
        })
      }
      return
    }
    // Hub: one durable bulk job that fetches in parallel and applies serially.
    await startJobMutation.mutateAsync({
      kind: 'update',
      targets: pending.map((u) => ({ name: u.name, version: u.latestVersion })),
      nodeIds: [node.id],
    })
  }, [updates, node.id, node.isHub, startJobMutation, updateMutation])

  const isPackageBusy = useCallback(
    (name: string): boolean => {
      const progress = jobProgressByPackage.get(name)
      return (
        updatingPackages.has(name) || (progress !== undefined && isTaskProgressActive(progress))
      )
    },
    [jobProgressByPackage, updatingPackages],
  )

  return {
    updateMap,
    blockedMap,
    offerCount,
    updatingPackages,
    updateErrors,
    dismissError,
    jobProgressByPackage,
    isPackageBusy,
    update,
    updateAll,
    bulkPending: startJobMutation.isPending,
    showBulkRestartToast,
  }
}
