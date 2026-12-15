import { useSystem } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { type ManualRunWatch, RUN_APPEAR_POLL_MS, watchManualRun } from './manual-run-watch'

/**
 * Follows one accepted manual-run request: polls the automation's history until a
 * manual trace newer than the request shows, or the wait times out. Idle (`null`)
 * while no request is awaited.
 */
export function useManualRunWatch(
  request: { readonly blockId: string; readonly requestedAt: number } | null,
): ManualRunWatch | null {
  const [now, setNow] = useState(() => Date.now())
  const system = useSystem()
  const blockId = request?.blockId ?? null
  const traces = useQuery({
    queryKey: ['core-blocks', 'manual-run-traces', blockId],
    queryFn: () => system.trpcClient.coreBlocks.getTraces.query({ blockId: blockId ?? '' }),
    enabled: blockId !== null,
    retry: false,
    refetchInterval: RUN_APPEAR_POLL_MS,
    gcTime: 0,
  })
  useEffect(() => {
    if (request === null) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), RUN_APPEAR_POLL_MS)
    return () => clearInterval(id)
  }, [request])
  if (request === null) return null
  return watchManualRun({
    traces: traces.data?.traces,
    requestedAt: request.requestedAt,
    now,
  })
}
