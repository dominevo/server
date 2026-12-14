/**
 * use-node-update-job — a node's server update as state: started by one explicit action, followed
 * through the hub's answer, then through the node's status until it runs the target (or the wait ends).
 */
import { useCallback, useEffect, useState } from 'react'
import { nodeRouting, useApplyServerUpdate } from './home-api.js'
import { parseServerActionResult, type ServerStatus } from './home-schemas.js'
import {
  UPDATE_SETTLE_TIMEOUT_MS,
  isJobRunning,
  jobAfterCallError,
  jobAfterResult,
  jobAfterStatus,
  jobAfterTimeout,
  startedJob,
  type UpdateJob,
} from './update-job-model.js'

export interface NodeUpdateJob {
  /** `null`: no update was started from this screen. */
  readonly job: UpdateJob | null
  readonly start: (target: string | null) => void
  /** Feed every status answer: it is what ends a running job. */
  readonly observe: (status: ServerStatus) => void
  readonly dismiss: () => void
}

const MALFORMED_RESULT = 'The hub answered in a shape this app does not know.'

/** `routedId` `null` is the hub. */
export function useNodeUpdateJob(routedId: string | null): NodeUpdateJob {
  const apply = useApplyServerUpdate()
  const { mutateAsync } = apply
  const [job, setJob] = useState<UpdateJob | null>(null)
  const running = isJobRunning(job)

  useEffect(() => {
    if (!running) return undefined
    const timer = setTimeout(
      () => setJob((j) => (j === null ? j : jobAfterTimeout(j))),
      UPDATE_SETTLE_TIMEOUT_MS,
    )
    return () => clearTimeout(timer)
  }, [running])

  const start = useCallback(
    (target: string | null) => {
      setJob(startedJob(target))
      mutateAsync(nodeRouting(routedId) ?? {}).then(
        (raw) => {
          const result = parseServerActionResult(raw)
          setJob((j) => {
            if (j === null) return j
            return result === null
              ? jobAfterCallError(j, MALFORMED_RESULT)
              : jobAfterResult(j, result)
          })
        },
        (err: unknown) => {
          const message = err instanceof Error ? err.message : String(err)
          setJob((j) => (j === null ? j : jobAfterCallError(j, message)))
        },
      )
    },
    [mutateAsync, routedId],
  )
  const observe = useCallback(
    (status: ServerStatus) => setJob((j) => (j === null ? j : jobAfterStatus(j, status))),
    [],
  )
  const dismiss = useCallback(() => setJob(null), [])
  return { job, start, observe, dismiss }
}
