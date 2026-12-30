/**
 * A light switched off from the list of the lights that are on would jump away under the finger, and
 * nobody could take it back. It keeps its place for some seconds, then leaves.
 *
 * What counts is the time it was pressed, not a timer: a hidden page runs its timers late, and on the
 * way back the row must be gone at the first look.
 */
import type { ResolvedWidget } from '@dominevo/types'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useDashboardHost } from './host'

export const KEPT_MS = 5_000

type HubRow = Extract<ResolvedWidget, { kind: 'list' }>['rows'][number]

export interface AutoRow extends HubRow {
  /** Pressed here a moment ago: it leaves by itself, unless the hub still finds it. */
  readonly pressed: boolean
}

export interface AnsweredLists {
  /** When it was asked: what was pressed after that is not in it. */
  readonly askedAt: number
  readonly widgets: readonly ResolvedWidget[]
}

interface Press {
  readonly widgetId: string
  readonly row: HubRow
  /** Its place in the list. */
  readonly index: number
  readonly at: number
}

const isKept = ({ at }: Press, now: number): boolean => now >= at && now < at + KEPT_MS

/** The rows as drawn at `now`. Pure. */
export function rowsShown(
  rows: readonly HubRow[],
  askedAt: number,
  presses: readonly Press[],
  now: number,
): readonly AutoRow[] {
  const pressOf = new Map(presses.map((press) => [press.row.deviceId, press]))
  const drawn = rows.flatMap((row): readonly AutoRow[] => {
    const press = pressOf.get(row.deviceId)
    if (press === undefined) return [{ ...row, pressed: false }]
    if (isKept(press, now)) return [{ ...row, pressed: true }]
    // Its time is over and the hub was not asked since: this answer is from before the press.
    return askedAt > press.at ? [{ ...row, pressed: false }] : []
  })
  const gone = presses
    .filter((press) => isKept(press, now))
    .filter(({ row }) => !rows.some(({ deviceId }) => deviceId === row.deviceId))
    .toSorted((a, b) => a.index - b.index)
  return gone.reduce<readonly AutoRow[]>(
    (all, { row, index }) => all.toSpliced(index, 0, { ...row, pressed: true }),
    drawn,
  )
}

export interface PressedRows {
  readonly rowsOf: (widgetId: string) => readonly AutoRow[]
  readonly press: (widgetId: string, deviceId: number) => void
  /** The command did not run: the row is what the hub says it is. */
  readonly release: (widgetId: string, deviceId: number) => void
}

export function usePressedRows(batches: readonly AnsweredLists[] | undefined): PressedRows {
  const { attention } = useDashboardHost()
  const [presses, setPresses] = useState<readonly Press[]>([])
  // Only to draw again: every row is judged by the clock when it is drawn.
  const [now, setNow] = useState(() => Date.now())

  const lists = useMemo(
    () =>
      new Map(
        batches?.flatMap(({ askedAt, widgets }) =>
          widgets.flatMap((one) =>
            one.kind === 'list' ? [[one.widgetId, { askedAt, rows: one.rows }] as const] : [],
          ),
        ),
      ),
    [batches],
  )
  const rowsOf = useCallback(
    (widgetId: string): readonly AutoRow[] => {
      const list = lists.get(widgetId)
      if (!list) return []
      const own = presses.filter((press) => press.widgetId === widgetId)
      return rowsShown(list.rows, list.askedAt, own, Math.max(now, Date.now()))
    },
    [lists, presses, now],
  )
  const press = useCallback(
    (widgetId: string, deviceId: number): void => {
      const shown = rowsOf(widgetId)
      const index = shown.findIndex((row) => row.deviceId === deviceId)
      const pressed = shown[index]
      if (!pressed) return
      const { pressed: _again, ...row } = pressed
      const at = Date.now()
      setPresses((old) => [
        ...old.filter((one) => one.widgetId !== widgetId || one.row.deviceId !== deviceId),
        { widgetId, row, index, at },
      ])
      setNow(at)
    },
    [rowsOf],
  )

  const release = useCallback((widgetId: string, deviceId: number): void => {
    setPresses((old) =>
      old.filter((one) => one.widgetId !== widgetId || one.row.deviceId !== deviceId),
    )
  }, [])

  const next = presses
    .filter((one) => isKept(one, now))
    .reduce((soonest, { at }) => Math.min(soonest, at + KEPT_MS), Number.POSITIVE_INFINITY)
  useEffect(() => {
    if (next === Number.POSITIVE_INFINITY) return undefined
    const look = (): void => setNow(Date.now())
    const timer = setTimeout(look, Math.max(0, next - Date.now()))
    const stop = attention.subscribe(look)
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [next, attention])
  return { rowsOf, press, release }
}
