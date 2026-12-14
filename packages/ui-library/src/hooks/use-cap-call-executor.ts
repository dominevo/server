import { useCallback, useMemo, useRef, useState } from 'react'
import { createCapCallExecutor } from '../headless/settings-form/execute'
import type { ExecuteCalls } from '../headless/settings-form/cap-call'
import { useSystem } from '../contexts/system-context'

export interface CapCallExecutor {
  readonly execute: ExecuteCalls
  /** At least one call is travelling (the form's `disabled` while a write is in flight). */
  readonly pending: boolean
}

/** The web's `execute` for `useSettingsForm`: call descriptors over the hub's tRPC client. */
export function useCapCallExecutor(): CapCallExecutor {
  const system = useSystem()
  const client = system.trpcClient
  const inFlight = useRef(0)
  const [pending, setPending] = useState(false)
  const inner = useMemo(() => createCapCallExecutor(client), [client])
  const execute = useCallback<ExecuteCalls>(
    async (calls) => {
      inFlight.current += 1
      setPending(true)
      try {
        return await inner(calls)
      } finally {
        inFlight.current -= 1
        if (inFlight.current === 0) setPending(false)
      }
    },
    [inner],
  )
  return { execute, pending }
}
