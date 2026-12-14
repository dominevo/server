/**
 * use-cap-executor — runs the engine's call descriptors on the kit's hub client. A descriptor names
 * a capability (`device-manager`); the kit addresses it by its router key (`deviceManager`).
 */
import { useCallback } from 'react'
import { useCapClient } from '@dominevo/viewer-kit'
import { routerKeyOf, type CapCallResults, type ExecuteCalls } from '@dominevo/ui-library/headless'

/** Calls run one after the other; a refused call is reported in its place and never stops the rest. */
export function useCapExecutor(): ExecuteCalls {
  const client = useCapClient()
  return useCallback<ExecuteCalls>(
    async (calls): Promise<CapCallResults> => {
      const results: PromiseSettledResult<unknown>[] = []
      for (const call of calls) {
        try {
          const value = await client.mutate(routerKeyOf(call.cap), call.method, call.input)
          results.push({ status: 'fulfilled', value })
        } catch (reason) {
          results.push({ status: 'rejected', reason })
        }
      }
      return results
    },
    [client],
  )
}
