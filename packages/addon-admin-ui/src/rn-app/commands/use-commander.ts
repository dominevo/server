/**
 * The commands of the dashboards, kept above their pages: a command goes on, and what came of it is
 * kept, whatever page is looked at. One at a time for a device; a lock, a door, a gate and an alarm
 * are asked first; what is shown afterwards is what the hub says, and a command is never sent again
 * on its own.
 */
import type { DeviceTile } from '@dominevo/types'
import { REQUEST_SETTLE_MS } from '@dominevo/ui-library/headless'
import { logger, useCapClient, useKitFrameActive } from '@dominevo/viewer-kit'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useDashboardHost } from '../../dashboards/data/host'
import { askingFirst } from '../../dashboards/model/asks-first'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { createHubReads } from '../hub-reads'
import { type Outcome, type Question, type ShownPage, signatureOf } from './outcome'
import { send } from './send'

/** A device that has not moved by then is shown as the hub has it. */
export const RUNNING_BOUND_MS = 15_000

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
  /** The page on screen and its tiles, each time they or what is waited for change. */
  readonly show: (page: ShownPage) => void
  readonly leave: (pageId: string) => void
}

const notSent = (deviceId: number, reason: string): void =>
  logger.info('dashboards', 'command not sent', { tags: { deviceId }, reason })

export function useCommander(): Commander {
  const client = useCapClient()
  const { language } = useDashboardHost()
  const active = useKitFrameActive()
  const [outcomes, setOutcomes] = useState<ReadonlyMap<number, Outcome>>(new Map())
  const [question, setQuestion] = useState<Question | null>(null)
  const shown = useRef<ShownPage | null>(null)
  const known = useRef(outcomes)
  const asked = useRef(question)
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

  const refuse = useCallback(
    (deviceId: number, who: Pick<Outcome, 'name' | 'icon' | 'ask'>, reason: string) => {
      notSent(deviceId, reason)
      const { name, icon, ask } = who
      mark(deviceId, { status: 'failed', name, icon, ask, reason, before: '', answered: null })
    },
    [mark],
  )

  const run = useCallback(
    async (deviceId: number, tile: DeviceTile, ask: TileAsk): Promise<void> => {
      const { name, icon } = tile
      const before = signatureOf(tile)
      const running: Outcome = {
        status: 'running',
        name,
        icon,
        ask,
        reason: null,
        before,
        answered: null,
      }
      flying.current.add(deviceId)
      mark(deviceId, running)
      const sent = await send({ client, locale: language, signal: stop.current.signal }, tile, ask)
      flying.current.delete(deviceId)
      if (stop.current.signal.aborted) return
      // The answer goes into the page on screen; into values from before, never.
      const page = shown.current?.tiles
      if (sent.kind === 'ran') {
        if (sent.tile && page && !page.stale) page.replace(deviceId, sent.tile)
        else if (sent.tile) page?.reload()
        if (!sent.pending && sent.tile) return mark(deviceId, null)
        page?.settle()
        mark(deviceId, { ...running, answered: sent.tile ? signatureOf(sent.tile) : before })
        const bound = setTimeout(() => {
          mark(deviceId, null)
          shown.current?.tiles.reload()
        }, RUNNING_BOUND_MS)
        bounds.current.set(deviceId, bound)
        return
      }
      if (sent.kind === 'unknown') {
        return mark(deviceId, { ...running, status: 'unsure', reason: 'outcomeUnknown' })
      }
      const reason = sent.kind === 'refused' ? sent.reason : 'notConnected'
      mark(deviceId, { ...running, status: 'failed', reason })
      if (sent.kind === 'refused') page?.reload()
    },
    [client, language, mark],
  )

  const open = useCallback((next: Question | null) => {
    asked.current = next
    setQuestion(next)
  }, [])

  const ask = useCallback(
    (deviceId: number, given: TileAsk) => {
      const before = known.current.get(deviceId)
      // On its way, or nobody knows its end: the tile and the pinned line say so already.
      if (flying.current.has(deviceId) || before?.status === 'running')
        return notSent(deviceId, 'running')
      if (before?.status === 'unsure') return notSent(deviceId, 'unsure')
      if (asked.current) return notSent(deviceId, 'question open')
      const page = shown.current
      const read = page?.tiles.tileOf(deviceId)
      if (!page || read?.status !== 'ok') {
        const who = { name: before?.name ?? given.label, icon: before?.icon ?? '', ask: given }
        return refuse(deviceId, who, 'elsewhere')
      }
      const { tile } = read
      const no = (reason: string): void =>
        refuse(deviceId, { name: tile.name, icon: tile.icon, ask: given }, reason)
      if (!page.tiles.connected) return no('notConnected')
      if (page.tiles.stale) return no('old')
      // A code is typed on the pad of the web page: the app neither takes nor keeps one.
      if (given.needsInput === true) return no('dashboardsApp.tile.onWeb')
      const guarded = askingFirst(tile, given)
      const confirm = guarded.confirm ?? (tile.guarded ? 'action' : null)
      if (!confirm) return void run(deviceId, tile, guarded)
      mark(deviceId, null)
      open({
        deviceId,
        pageId: page.pageId,
        ask: guarded,
        confirm,
        name: tile.name,
        state: tile.stateText.text,
        signature: signatureOf(tile),
        openedAt: performance.now(),
      })
    },
    [mark, refuse, run, open],
  )

  const dismiss = useCallback(() => open(null), [open])

  const confirm = useCallback(() => {
    const given = asked.current
    // A double tap on the tile must not land on the yes.
    if (!given || performance.now() < given.openedAt + REQUEST_SETTLE_MS) return
    dismiss()
    const { deviceId } = given
    if (flying.current.has(deviceId)) return notSent(deviceId, 'running')
    const tiles = shown.current?.tiles
    const read = tiles?.tileOf(deviceId)
    const tile = read?.status === 'ok' ? read.tile : null
    const no = (reason: string): void =>
      refuse(
        deviceId,
        { name: tile?.name ?? given.name, icon: tile?.icon ?? '', ask: given.ask },
        reason,
      )
    if (!tiles || !tile) return no('elsewhere')
    if (!tiles.connected) return no('notConnected')
    if (tiles.stale) return no('old')
    if (signatureOf(tile) !== given.signature) return no('refused.stale')
    void run(deviceId, tile, given.ask)
  }, [dismiss, refuse, run])

  const retry = useCallback(
    (deviceId: number) => {
      const before = known.current.get(deviceId)
      if (before?.status === 'failed') ask(deviceId, before.ask)
    },
    [ask],
  )

  const check = useCallback(
    (deviceId: number) => {
      const read = createHubReads(client).deviceTiles.getTiles
      void read.query({ deviceIds: [deviceId], locale: language }).then(
        (answer) => {
          if (stop.current.signal.aborted) return
          const tile = answer.unchanged ? null : answer.tiles[0]
          const page = shown.current?.tiles
          if (tile && page && !page.stale) page.replace(deviceId, tile)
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

  const show = useCallback(
    (page: ShownPage) => {
      shown.current = page
      const { tileOf, stale } = page.tiles
      // Running until the hub says something that is neither what it said before nor its answer.
      for (const [deviceId, { before, answered }] of known.current) {
        const read = tileOf(deviceId)
        if (answered === null || stale || read.status !== 'ok') continue
        const now = signatureOf(read.tile)
        if (now !== before && now !== answered) mark(deviceId, null)
      }
      // A question stays only where it was asked, about a device that is there.
      const given = asked.current
      if (!given) return
      if (given.pageId !== page.pageId || tileOf(given.deviceId).status !== 'ok') dismiss()
    },
    [mark, dismiss],
  )

  const leave = useCallback(
    (pageId: string) => {
      if (shown.current?.pageId === pageId) shown.current = null
      if (asked.current?.pageId === pageId) dismiss()
    },
    [dismiss],
  )

  // Nobody is looking: the question closes, and nothing is sent.
  useEffect(() => {
    if (!active) dismiss()
  }, [active, question, dismiss])

  return { outcomes, question, ask, confirm, dismiss, retry, check, forget, show, leave }
}
