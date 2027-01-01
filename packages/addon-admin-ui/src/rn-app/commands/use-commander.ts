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
import { OFF } from '../../dashboards/model/alarm-modes'
import { askingFirst } from '../../dashboards/model/asks-first'
import { drawnDevice } from '../../dashboards/model/containers'
import type { TileAsk } from '../../dashboards/model/tile-ask'
import { createHubReads } from '../hub-reads'
import { type OnSent, type Outcome, type Question, type ShownPage, signatureOf } from './outcome'
import { type AlarmOrder, type Sending, type Sent, send, sendAlarm } from './send'

/** A device that has not moved by then is shown as the hub has it. */
export const RUNNING_BOUND_MS = 15_000

export interface Commander {
  readonly outcomes: ReadonlyMap<number, Outcome>
  readonly question: Question | null
  readonly ask: (deviceId: number, ask: TileAsk, onSent?: OnSent) => void
  /** A mode of an alarm no command of its tile brings to: asked, then sent to the panel. */
  readonly askAlarm: (deviceId: number, order: AlarmOrder) => void
  /**
   * Sent to the panel at once: the code typed for it was the yes. The code is not kept. `signature`
   * is what the tile said when the pad opened: another one since, and nothing is sent.
   */
  readonly sendCode: (deviceId: number, order: AlarmOrder, code: string, signature: string) => void
  readonly confirm: () => void
  readonly dismiss: () => void
  /** The same command again, asked again where it was asked. */
  readonly retry: (deviceId: number) => void
  /** Reads the device; it sends nothing. */
  readonly check: (deviceId: number) => void
  readonly forget: (deviceId: number) => void
  /** What became of a key of a remote, which the tile sends itself: said like any command. */
  readonly keyed: (deviceId: number, key: KeyPressed, sent: Sent) => void
  /** The page on screen and its tiles, each time they or what is waited for change. */
  readonly show: (page: ShownPage) => void
  readonly leave: (pageId: string) => void
}

/** What the line of an alarm's command is about: its words, and nothing of what was typed. */
const askOfOrder = ({ mode, label }: AlarmOrder): TileAsk => ({
  command: { via: 'control', control: `alarm.${mode}` },
  label,
  confirm: mode === OFF ? 'disarm' : 'action',
})

/** A command of an alarm is not sent again from its line. */
const onceOf = (ask: TileAsk): Pick<Outcome, 'noRetry'> =>
  ask.command.via === 'control' && ask.command.control.startsWith('alarm.') ? { noRetry: true } : {}

const notSent = (deviceId: number, reason: string): void =>
  logger.info('dashboards', 'command not sent', { tags: { deviceId }, reason })

/** The key of a remote that was pressed, and whose it is. */
export interface KeyPressed {
  readonly name: string
  readonly icon: string
  readonly label: string
  readonly role: string
}

const KEY_CONTROL = 'remote.'

const isKey = ({ command }: TileAsk): boolean =>
  command.via === 'control' && command.control.startsWith(KEY_CONTROL)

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
      mark(deviceId, {
        status: 'failed',
        name,
        icon,
        ask,
        reason,
        before: '',
        answered: null,
        ...onceOf(ask),
      })
    },
    [mark],
  )

  const keyed = useCallback(
    (deviceId: number, key: KeyPressed, sent: Sent) => {
      // A command of the tile on its way says its own.
      if (flying.current.has(deviceId)) return
      if (sent.kind === 'ran') {
        const before = known.current.get(deviceId)
        if (before && isKey(before.ask)) mark(deviceId, null)
        return
      }
      const { name, icon, label, role } = key
      const ask: TileAsk = {
        command: { via: 'control', control: `${KEY_CONTROL}${role}` },
        label,
        confirm: null,
      }
      const unsure = sent.kind === 'unknown'
      const reason = unsure
        ? (sent.reason ?? 'outcomeUnknown')
        : sent.kind === 'refused'
          ? sent.reason
          : 'notConnected'
      const status = unsure ? 'unsure' : 'failed'
      const said: Outcome = { status, name, icon, ask, reason, before: '', answered: null }
      mark(deviceId, { ...said, noRetry: true })
    },
    [mark],
  )

  const run = useCallback(
    async (
      deviceId: number,
      tile: DeviceTile,
      ask: TileAsk,
      {
        deliver = (sending) => send(sending, tile, ask),
        onSent,
      }: {
        readonly deliver?: (sending: Sending) => Promise<Sent>
        readonly onSent?: OnSent | undefined
      } = {},
    ): Promise<void> => {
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
        ...onceOf(ask),
        ...(onSent && { onSent }),
      }
      flying.current.add(deviceId)
      mark(deviceId, running)
      onSent?.(true)
      const sent = await deliver({ client, locale: language, signal: stop.current.signal })
      flying.current.delete(deviceId)
      if (stop.current.signal.aborted) return
      // The answer goes into the page on screen; into values from before, never.
      const page = shown.current?.tiles
      if (sent.kind === 'ran') {
        onSent?.(true)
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
      onSent?.(false)
      if (sent.kind === 'unknown') {
        const reason = sent.reason ?? 'outcomeUnknown'
        return mark(deviceId, { ...running, status: 'unsure', reason })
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

  /** The device as a command may be taken for now; `null` when it may not, which is said. */
  const takenFor = useCallback(
    (deviceId: number, given: TileAsk): { pageId: string; tile: DeviceTile } | null => {
      const before = known.current.get(deviceId)
      // On its way, or nobody knows its end: the tile and the pinned line say so already.
      if (flying.current.has(deviceId) || before?.status === 'running') {
        notSent(deviceId, 'running')
        return null
      }
      if (before?.status === 'unsure' || asked.current) {
        notSent(deviceId, before?.status === 'unsure' ? 'unsure' : 'question open')
        return null
      }
      const page = shown.current
      const read = page?.tiles.tileOf(deviceId)
      if (!page || read?.status !== 'ok') {
        const who = { name: before?.name ?? given.label, icon: before?.icon ?? '', ask: given }
        refuse(deviceId, who, 'elsewhere')
        return null
      }
      const { tile } = read
      const away = !page.tiles.connected ? 'notConnected' : page.tiles.stale ? 'old' : null
      if (away) {
        refuse(deviceId, { name: tile.name, icon: tile.icon, ask: given }, away)
        return null
      }
      return { pageId: page.pageId, tile }
    },
    [refuse],
  )

  const put = useCallback(
    (
      deviceId: number,
      { pageId, tile }: { pageId: string; tile: DeviceTile },
      asking: Pick<Question, 'ask' | 'confirm' | 'alarm' | 'onSent'>,
    ) => {
      mark(deviceId, null)
      open({
        deviceId,
        pageId,
        ...asking,
        name: tile.name,
        state: tile.stateText.text,
        signature: signatureOf(tile),
        openedAt: performance.now(),
      })
    },
    [mark, open],
  )

  const ask = useCallback(
    (deviceId: number, given: TileAsk, onSent?: OnSent) => {
      const taken = takenFor(deviceId, given)
      if (!taken) return
      const { tile } = taken
      // A code is typed on the pad of a sheet, never carried by a command of a tile.
      if (given.needsInput === true) {
        const who = { name: tile.name, icon: tile.icon, ask: given }
        return refuse(deviceId, who, 'dashboardsApp.tile.onWeb')
      }
      const guarded = askingFirst(tile, given)
      const confirm = guarded.confirm ?? (tile.guarded ? 'action' : null)
      if (!confirm) return void run(deviceId, tile, guarded, { onSent })
      put(deviceId, taken, { ask: guarded, confirm, onSent })
    },
    [takenFor, refuse, run, put],
  )

  const askAlarm = useCallback(
    (deviceId: number, order: AlarmOrder) => {
      const given = askOfOrder(order)
      const taken = takenFor(deviceId, given)
      if (taken)
        put(deviceId, taken, { ask: given, confirm: given.confirm ?? 'action', alarm: order })
    },
    [takenFor, put],
  )

  const sendCode = useCallback(
    (deviceId: number, order: AlarmOrder, code: string, signature: string) => {
      const given = askOfOrder(order)
      const taken = takenFor(deviceId, given)
      if (!taken) return
      if (signatureOf(taken.tile) !== signature) {
        const { name, icon } = taken.tile
        return refuse(deviceId, { name, icon, ask: given }, 'refused.stale')
      }
      const drawn = drawnDevice(taken.tile, deviceId)
      void run(deviceId, taken.tile, given, {
        deliver: (sending) => sendAlarm(sending, drawn, order, code),
      })
    },
    [takenFor, refuse, run],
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
    const order = given.alarm
    if (!order) return void run(deviceId, tile, given.ask, { onSent: given.onSent })
    const drawn = drawnDevice(tile, deviceId)
    void run(deviceId, tile, given.ask, {
      deliver: (sending) => sendAlarm(sending, drawn, order, null),
    })
  }, [dismiss, refuse, run])

  const retry = useCallback(
    (deviceId: number) => {
      const before = known.current.get(deviceId)
      if (before?.status === 'failed' && !before.noRetry) {
        ask(deviceId, before.ask, before.onSent)
      }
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

  return {
    outcomes,
    question,
    ask,
    askAlarm,
    sendCode,
    confirm,
    dismiss,
    retry,
    check,
    forget,
    keyed,
    show,
    leave,
  }
}
