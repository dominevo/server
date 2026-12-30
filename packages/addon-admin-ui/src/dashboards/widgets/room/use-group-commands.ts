/** One press for several devices: a command for each, and what is said when some did not run. */
import { isHubNotConnectedError } from '@dominevo/sdk'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../../data/page-tiles'
import type { DeviceAsk } from '../../model/lamps'
import { failureText, refusalText, useProblem, useSendTo } from '../use-tile-commands'

export interface GroupCommands {
  /** A command runs, or the hub is away. */
  readonly blocked: boolean
  readonly connected: boolean
  /** What did not run; it leaves by itself. */
  readonly problem: string | null
  /** `false` when not one of them ran. */
  readonly askAll: (asks: readonly DeviceAsk[]) => Promise<boolean>
  /** The same, and how many did not run. */
  readonly askEach: (asks: readonly DeviceAsk[]) => Promise<number>
}

export function useGroupCommands(): GroupCommands {
  const { t } = useTranslation()
  const { connected, replace, settle, reload } = usePageTilesContext()
  const send = useSendTo()
  const { text: problem, tell } = useProblem()
  const [running, setRunning] = useState(0)

  /** `null` when it ran, else why not. */
  const run = useCallback(
    async ({ deviceId, tile, ask }: DeviceAsk): Promise<string | null> => {
      try {
        const result = await send(tile, ask)
        if (result.status === 'refused') reload()
        else {
          if (result.tile) replace(deviceId, result.tile)
          if (result.pending || !result.tile) settle()
        }
        return refusalText(result, t)
      } catch (error) {
        // It may have run: what is shown is read again, not guessed.
        if (!isHubNotConnectedError(error)) settle()
        return failureText(error, t)
      }
    },
    [send, t, reload, replace, settle],
  )

  const askEach = useCallback(
    async (asks: readonly DeviceAsk[]): Promise<number> => {
      if (asks.length === 0) return 0
      tell(null)
      setRunning((n) => n + 1)
      const failed = (await Promise.all(asks.map(run))).filter((one) => one !== null)
      setRunning((n) => n - 1)
      const reasons = new Set(failed)
      const [reason] = failed
      const alike = failed.length === asks.length && reasons.size === 1 && reason !== undefined
      if (alike) tell(reason)
      else if (failed.length > 0) {
        tell(t('dashboards.room.someFailed', { count: failed.length, total: asks.length }))
      }
      return failed.length
    },
    [run, t, tell],
  )
  const askAll = useCallback(
    async (asks: readonly DeviceAsk[]): Promise<boolean> => (await askEach(asks)) < asks.length,
    [askEach],
  )
  return useMemo(
    () => ({ blocked: running > 0 || !connected, connected, problem, askAll, askEach }),
    [running, connected, problem, askAll, askEach],
  )
}
