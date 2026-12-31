/** Runs what a person pressed on a tile, through the hub and with the authority the tile names. */
import { isCommandOutcomeUnknownError, isHubNotConnectedError } from '@dominevo/sdk'
import type { DeviceTile, TileRunResult } from '@dominevo/types'
import { heroLang, useConfirm, useTrpcClient } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { sendNow } from '../admin/send-now'
import { usePageTilesContext } from '../data/page-tiles'
import { askingFirst, isGuarded } from '../model/asks-first'
import type { TileAsk } from '../model/tile-ask'
import {
  CONFIRM_KEY,
  commandInput,
  REFUSAL_KEY,
  STEP_WAIT_MS,
  steppedTo,
} from '../model/tile-command'
import { WidgetTapsContext } from './Tap'

const PROBLEM_SHOWN_MS = 6_000

export type { TileAsk }

export interface TileCommands {
  /** A command runs, or the hub is away: nothing else can be pressed. */
  readonly blocked: boolean
  readonly connected: boolean
  /** Why the last command did not run; it leaves by itself. */
  readonly problem: string | null
  /** `true` when the hub said that it ran: not when it was refused, called off, or nobody can tell. */
  readonly ask: (ask: TileAsk) => Promise<boolean>
  /** The detail of the device over the page, for what a tile cannot do. Nothing in the editor. */
  readonly openDevice: () => void
}

/** Sends one command to one tile. */
export function useSendTo(): (tile: DeviceTile, ask: TileAsk) => Promise<TileRunResult> {
  const client = useTrpcClient()
  const locale = heroLang(useTranslation().i18n.language)
  return useCallback(
    (tile, ask) => {
      const sent = commandInput(tile, ask, locale)
      return sendNow((signal) =>
        sent.method === 'run'
          ? client.deviceTiles.run.mutate(sent.input, { signal })
          : client.deviceTiles.runControl.mutate(sent.input, { signal }),
      )
    },
    [client, locale],
  )
}

interface Problem {
  readonly text: string | null
  readonly tell: (text: string | null) => void
}

/** Why something did not run, for as long as it is shown. */
export function useProblem(): Problem {
  const [text, tell] = useState<string | null>(null)
  useEffect(() => {
    if (text === null) return undefined
    const timer = setTimeout(() => tell(null), PROBLEM_SHOWN_MS)
    return () => clearTimeout(timer)
  }, [text])
  return { text, tell }
}

/** `null` when it ran, else what to tell the person. */
export function refusalText(result: TileRunResult, t: TFunction): string | null {
  return result.status === 'ok' ? null : t(`dashboards.tile.${REFUSAL_KEY[result.reason]}`)
}

/** What to tell the person of a command nobody answered as asked. */
export function failureText(error: unknown, t: TFunction): string {
  if (isHubNotConnectedError(error)) return t('dashboards.tile.notConnected')
  return t(
    isCommandOutcomeUnknownError(error)
      ? 'dashboards.tile.outcomeUnknown'
      : 'dashboards.tile.commandFailed',
  )
}

/** What a surface does with the answer of a command. */
export interface CommandEffects {
  /** The device the surface was given: a tile can stand for another. */
  readonly deviceId: number
  readonly connected: boolean
  /** The tile the hub answered. */
  readonly replace: (tile: DeviceTile) => void
  /** Read again shortly: the device is still moving. */
  readonly settle: () => void
  readonly reload: () => void
}

/** `deviceId` is the one the widget names: a tile can stand for another. */
export function useTileCommands(deviceId: number, tile: DeviceTile): TileCommands {
  const { replace, settle, reload, connected } = usePageTilesContext()
  const effects = useMemo<CommandEffects>(
    () => ({ deviceId, connected, settle, reload, replace: (next) => replace(deviceId, next) }),
    [connected, settle, reload, replace, deviceId],
  )
  return useCommands(tile, effects)
}

export function useCommands(tile: DeviceTile, effects: CommandEffects): TileCommands {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const taps = useContext(WidgetTapsContext)
  const send = useSendTo()
  const { deviceId, replace, settle, reload, connected } = effects
  const { text: problem, tell } = useProblem()
  const [running, setRunning] = useState(0)
  const flying = useRef(false)

  const run = useCallback(
    async (ask: TileAsk): Promise<string | null> => {
      flying.current = true
      setRunning((n) => n + 1)
      try {
        const result = await send(tile, ask)
        const refused = refusalText(result, t)
        if (result.status === 'refused') reload()
        else {
          if (result.tile) replace(result.tile)
          if (result.pending || !result.tile) settle()
        }
        return refused
      } catch (error) {
        // The command may have run: what is shown is read again, not guessed.
        if (!isHubNotConnectedError(error)) settle()
        return failureText(error, t)
      } finally {
        flying.current = false
        setRunning((n) => n - 1)
      }
    },
    [send, tile, t, reload, replace, settle],
  )

  const openDevice = useCallback(() => taps?.openDevice(deviceId), [taps, deviceId])

  const ask = useCallback(
    async (given: TileAsk): Promise<boolean> => {
      // The buttons fade one drawing later than the press: a lock or an alarm takes one at a time.
      if (flying.current && isGuarded(tile)) return false
      const asked = askingFirst(tile, given)
      tell(null)
      if (asked.needsInput === true) {
        openDevice()
        return false
      }
      if (!asked.confirm) {
        const refused = await run(asked)
        tell(refused)
        return refused === null
      }
      return confirm({
        title: t(`dashboards.tile.${CONFIRM_KEY[asked.confirm]}`, {
          name: tile.name,
          action: asked.label,
        }),
        message: t('dashboards.tile.confirm.now', { state: tile.stateText.text }),
        confirmLabel: asked.label,
        // The press that opened it is often the first of two.
        deliberate: true,
        action: async () => {
          const refused = await run(asked)
          if (refused !== null) throw new Error(refused)
        },
      })
    },
    [tell, openDevice, run, confirm, t, tile],
  )
  return useMemo(
    () => ({ blocked: running > 0 || !connected, connected, problem, ask, openDevice }),
    [running, connected, problem, ask, openDevice],
  )
}

/** What a stepper asks for while it is pressed again and again: only the last number is sent. */
export interface SteppedValue {
  readonly value: number | null
  readonly step: (by: number) => void
}

export function useSteppedValue(
  reported: number | null,
  min: number,
  max: number,
  send: (value: number) => Promise<unknown>,
): SteppedValue {
  const [asked, setAsked] = useState<number | null>(null)
  const waiting = useRef<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef(send)
  latest.current = send

  const flush = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    const value = waiting.current
    waiting.current = null
    if (value === null) return
    void latest.current(value).finally(() => {
      // Pressed again meanwhile: that number is still on its way.
      if (waiting.current === null) setAsked(null)
    })
  }, [])
  // Leaving the page does not lose what was pressed.
  useEffect(() => flush, [flush])

  const value = asked ?? reported
  const step = useCallback(
    (by: number) => {
      const from = waiting.current ?? value
      if (from === null) return
      const next = steppedTo(from, by, min, max)
      waiting.current = next
      setAsked(next)
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = setTimeout(flush, STEP_WAIT_MS)
    },
    [value, min, max, flush],
  )
  return { value, step }
}
