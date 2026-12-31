/**
 * The commands of one page. One at a time for a device; a lock, a door, a gate and an alarm are asked
 * first; what is shown afterwards is what the hub says, and a command is never sent again on its own.
 */
import type { DeviceTile } from '@dominevo/types'
import { useCapClient, useKitFrameActive } from '@dominevo/viewer-kit'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import type { PageTiles } from '../../dashboards/data/page-tiles'
import { askingFirst } from '../../dashboards/model/asks-first'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { createHubReads } from '../hub-reads'
import { send } from './send'

/** A device that has not moved by then is shown as the hub has it. */
export const RUNNING_BOUND_MS = 15_000

export interface Outcome {
  readonly status: 'running' | 'failed' | 'unsure'
  readonly name: string
  /** A key under `dashboardsApp.command` or a whole one; `null` while it runs. */
  readonly reason: string | null
  readonly ask: TileAsk
  /** What the tile said when the hub answered; `null` while the answer is awaited. */
  readonly baseline: string | null
}

export interface Question {
  readonly deviceId: number
  readonly pageId: string
  readonly ask: TileAsk
  readonly confirm: NonNullable<TileAsk['confirm']>
  readonly name: string
  readonly state: string
  /** What the tile said when it was asked. */
  readonly signature: string
}

export interface Commander {
  readonly outcomes: ReadonlyMap<number, Outcome>
  readonly question: Question | null
  readonly ask: (deviceId: number, ask: TileAsk) => void
  readonly confirm: () => void
  readonly dismiss: () => void
  /** The same command again, asked again where it was asked. */
  readonly retry: (deviceId: number) => void
  /** Reads the device; it sends nothing. */
  readonly check: (deviceId: number) => void
  readonly forget: (deviceId: number) => void
}

const signatureOf = ({ state, stateText, primary, secondary, thermal }: DeviceTile): string =>
  JSON.stringify([state, stateText.text, primary?.id, secondary, thermal])

export function useCommander(tiles: PageTiles, pageId: string): Commander {
  const client = useCapClient()
  const { language } = useDashboardHost()
  const active = useKitFrameActive()
  const [outcomes, setOutcomes] = useState<ReadonlyMap<number, Outcome>>(new Map())
  const [question, setQuestion] = useState<Question | null>(null)
  const live = useRef(tiles)
  live.current = tiles
  const known = useRef(outcomes)
  const asked = useRef(question)
  asked.current = question
  const flying = useRef(new Set<number>())
  const stop = useRef(new AbortController())
  const bounds = useRef(new Map<number, ReturnType<typeof setTimeout>>())

  const mark = useCallback((deviceId: number, outcome: Outcome | null) => {
    const next = new Map(known.current)
    if (outcome) next.set(deviceId, outcome)
    else next.delete(deviceId)
    known.current = next
    clearTimeout(bounds.current.get(deviceId))
    setOutcomes(next)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    stop.current = controller
    const timers = bounds.current
    return () => {
      controller.abort()
      for (const timer of timers.values()) clearTimeout(timer)
    }
  }, [])

  const run = useCallback(
    async (deviceId: number, tile: DeviceTile, ask: TileAsk): Promise<void> => {
      const running: Outcome = {
        status: 'running',
        name: tile.name,
        reason: null,
        ask,
        baseline: null,
      }
      flying.current.add(deviceId)
      mark(deviceId, running)
      const sent = await send({ client, locale: language, signal: stop.current.signal }, tile, ask)
      flying.current.delete(deviceId)
      if (stop.current.signal.aborted) return
      const { replace, settle, reload } = live.current
      if (sent.kind === 'ran') {
        if (sent.tile) replace(deviceId, sent.tile)
        if (!sent.pending && sent.tile) return mark(deviceId, null)
        settle()
        mark(deviceId, { ...running, baseline: signatureOf(sent.tile ?? tile) })
        const bound = setTimeout(() => {
          mark(deviceId, null)
          live.current.reload()
        }, RUNNING_BOUND_MS)
        bounds.current.set(deviceId, bound)
        return
      }
      if (sent.kind === 'unknown') {
        return mark(deviceId, { ...running, status: 'unsure', reason: 'outcomeUnknown' })
      }
      const reason = sent.kind === 'refused' ? sent.reason : 'notConnected'
      mark(deviceId, { ...running, status: 'failed', reason })
      if (sent.kind === 'refused') reload()
    },
    [client, language, mark],
  )

  const ask = useCallback(
    (deviceId: number, given: TileAsk) => {
      const { tileOf, connected, stale } = live.current
      const read = tileOf(deviceId)
      const before = known.current.get(deviceId)?.status
      if (read.status !== 'ok' || flying.current.has(deviceId)) return
      if (before === 'running' || before === 'unsure' || asked.current) return
      const { tile } = read
      const no = (reason: string): void =>
        mark(deviceId, {
          status: 'failed',
          name: tile.name,
          reason,
          ask: given,
          baseline: null,
        })
      if (!connected) return no('notConnected')
      if (stale) return no('old')
      // A code is typed on the pad of the web page: the app neither takes nor keeps one.
      if (given.needsInput === true) return no('dashboardsApp.tile.onWeb')
      const guarded = askingFirst(tile, given)
      const confirm = guarded.confirm ?? (tile.guarded ? 'action' : null)
      if (!confirm) return void run(deviceId, tile, guarded)
      mark(deviceId, null)
      const next = {
        deviceId,
        pageId,
        ask: guarded,
        confirm,
        name: tile.name,
        state: tile.stateText.text,
        signature: signatureOf(tile),
      }
      asked.current = next
      setQuestion(next)
    },
    [mark, run, pageId],
  )

  const dismiss = useCallback(() => {
    asked.current = null
    setQuestion(null)
  }, [])

  const confirm = useCallback(() => {
    const open = asked.current
    dismiss()
    if (!open || flying.current.has(open.deviceId)) return
    const { tileOf, connected, stale } = live.current
    const read = tileOf(open.deviceId)
    if (read.status !== 'ok') return
    const { tile } = read
    const no = (reason: string): void =>
      mark(open.deviceId, {
        status: 'failed',
        name: tile.name,
        reason,
        ask: open.ask,
        baseline: null,
      })
    if (!connected) return no('notConnected')
    if (stale) return no('old')
    if (signatureOf(tile) !== open.signature) return no('refused.stale')
    void run(open.deviceId, tile, open.ask)
  }, [dismiss, mark, run])

  const retry = useCallback(
    (deviceId: number) => {
      const before = known.current.get(deviceId)
      if (before?.status !== 'failed') return
      mark(deviceId, null)
      ask(deviceId, before.ask)
    },
    [mark, ask],
  )

  const check = useCallback(
    (deviceId: number) => {
      const read = createHubReads(client).deviceTiles.getTiles
      void read.query({ deviceIds: [deviceId], locale: language }).then(
        (answer) => {
          if (stop.current.signal.aborted) return
          const tile = answer.unchanged ? null : answer.tiles[0]
          if (tile) live.current.replace(deviceId, tile)
          mark(deviceId, null)
        },
        () => {
          const before = known.current.get(deviceId)
          if (before) mark(deviceId, { ...before, reason: 'checkFailed' })
        },
      )
    },
    [client, language, mark],
  )

  const forget = useCallback((deviceId: number) => mark(deviceId, null), [mark])

  // Running until the hub says something else of the device.
  useEffect(() => {
    for (const [deviceId, { baseline }] of outcomes) {
      const read = tiles.tileOf(deviceId)
      if (baseline !== null && read.status === 'ok' && signatureOf(read.tile) !== baseline) {
        mark(deviceId, null)
      }
    }
  }, [outcomes, tiles, mark])

  // A question stays only where it was asked: on screen, on its page, about a device that is there.
  useEffect(() => {
    if (!question) return
    const gone = tiles.tileOf(question.deviceId).status !== 'ok'
    if (!active || question.pageId !== pageId || gone) dismiss()
  }, [question, active, pageId, tiles, dismiss])

  return { outcomes, question, ask, confirm, dismiss, retry, check, forget }
}
