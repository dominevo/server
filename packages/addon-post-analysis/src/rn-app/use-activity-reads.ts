/**
 * use-activity-reads — the three sources of the Activity timeline as per-day reads with their own state.
 * Each loaded day asks `nc.listHistory` and `nc.listArtifacts` for its window, for the CALLER only (the
 * Activity shows a person's own notifications; an export has no owner, so it is not listed). Reloading
 * starts a new generation; an answer to an older one is dropped.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCapClient } from '@dominevo/viewer-kit'
import { callNcAction } from './nc-api.js'
import { NcHistoryAnswerSchema } from './nc-model.js'
import {
  activityDay,
  NcActivityFilesAnswerSchema,
  READ_OFF,
  READ_PENDING,
  readFilesDay,
  readHistoryDay,
  type ActivityDayRead,
  type ActivityFilesRead,
  type ActivityRead,
  type ActivityReads,
} from './activity-model.js'

export interface ActivityReadsState {
  readonly reads: ActivityReads
  readonly reload: () => void
  /** Changes with every reload: what was confirmed against an older read is asked again. */
  readonly generation: string
}

interface Generation {
  readonly key: string
  readonly history: Readonly<Record<number, ActivityRead<ActivityDayRead>>>
  readonly files: Readonly<Record<number, ActivityRead<ActivityFilesRead>>>
}

const EMPTY = (key: string): Generation => ({ key, history: {}, files: {} })

export function useActivityReads(days: number, now: number): ActivityReadsState {
  const client = useCapClient()
  const [nonce, setNonce] = useState(0)
  const key = `mine:${nonce}`
  const [gen, setGen] = useState<Generation>(() => EMPTY(key))
  const latest = useRef(key)
  latest.current = key
  const asked = useRef(new Set<string>())

  // A new scope or a reload starts over.
  useEffect(() => {
    asked.current = new Set()
    setGen(EMPTY(key))
  }, [key])

  const patch = useCallback((forKey: string, change: (g: Generation) => Generation): void => {
    if (latest.current !== forKey) return
    setGen((g) => (g.key === forKey ? change(g) : g))
  }, [])

  useEffect(() => {
    for (let i = 0; i < days; i++) {
      const ask = `${key}:day:${i}`
      if (asked.current.has(ask)) continue
      asked.current.add(ask)
      const day = activityDay(now, i)
      void readHistoryDay(
        (input) => callNcAction(client, 'nc.listHistory', input, NcHistoryAnswerSchema),
        (raw) => NcHistoryAnswerSchema.parse(raw),
        day,
        false,
      ).then((read) => patch(key, (g) => ({ ...g, history: { ...g.history, [i]: read } })))
      void readFilesDay(
        (input) => callNcAction(client, 'nc.listArtifacts', input, NcActivityFilesAnswerSchema),
        (raw) => NcActivityFilesAnswerSchema.parse(raw),
        day,
      ).then((read) => patch(key, (g) => ({ ...g, files: { ...g.files, [i]: read } })))
    }
  }, [client, days, key, now, patch])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  const reads = useMemo((): ActivityReads => {
    // The render before the reset effect runs still holds the previous generation: it is not shown.
    const g = gen.key === key ? gen : EMPTY(key)
    const history: ActivityRead<ActivityDayRead>[] = []
    const files: ActivityRead<ActivityFilesRead>[] = []
    for (let i = 0; i < days; i++) {
      history.push(g.history[i] ?? READ_PENDING)
      files.push(g.files[i] ?? READ_PENDING)
    }
    return { history, files, exports: READ_OFF }
  }, [gen, key, days])
  return { reads, reload, generation: key }
}
