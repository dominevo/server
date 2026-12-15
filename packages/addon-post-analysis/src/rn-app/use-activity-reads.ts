/**
 * use-activity-reads — the three sources of the Activity timeline as per-day reads with their own state.
 * Each loaded day asks `nc.listHistory` and `nc.listArtifacts` for its window; the recording exports are
 * one read (an administrator's Everyone scope: an export has no owner, so it is not "mine"). Changing the
 * scope or reloading starts a new generation; an answer to an older one is dropped.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCapClient } from '@dominevo/viewer-kit'
import { callNcAction } from './nc-api.js'
import { errorText, NcHistoryAnswerSchema } from './nc-model.js'
import {
  activityDay,
  answered,
  exportsInSpan,
  failed,
  NcActivityExportsAnswerSchema,
  NcActivityFilesAnswerSchema,
  READ_OFF,
  READ_PENDING,
  readFilesDay,
  readHistoryDay,
  type ActivityDayRead,
  type ActivityExport,
  type ActivityFilesRead,
  type ActivityRead,
  type ActivityReads,
} from './activity-model.js'

export interface ActivityReadsState {
  readonly reads: ActivityReads
  readonly reload: () => void
}

interface Generation {
  readonly key: string
  readonly history: Readonly<Record<number, ActivityRead<ActivityDayRead>>>
  readonly files: Readonly<Record<number, ActivityRead<ActivityFilesRead>>>
  readonly exports: ActivityRead<readonly ActivityExport[]>
}

const EMPTY = (key: string, withExports: boolean): Generation => ({
  key,
  history: {},
  files: {},
  exports: withExports ? READ_PENDING : READ_OFF,
})

export function useActivityReads(everyone: boolean, days: number, now: number): ActivityReadsState {
  const client = useCapClient()
  const [nonce, setNonce] = useState(0)
  const key = `${everyone ? 'all' : 'mine'}:${nonce}`
  const [gen, setGen] = useState<Generation>(() => EMPTY(key, everyone))
  const latest = useRef(key)
  latest.current = key
  const asked = useRef(new Set<string>())

  // A new scope or a reload starts over.
  useEffect(() => {
    asked.current = new Set()
    setGen(EMPTY(key, everyone))
  }, [key, everyone])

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
        everyone,
      ).then((read) => patch(key, (g) => ({ ...g, history: { ...g.history, [i]: read } })))
      void readFilesDay(
        (input) => callNcAction(client, 'nc.listArtifacts', input, NcActivityFilesAnswerSchema),
        (raw) => NcActivityFilesAnswerSchema.parse(raw),
        day,
      ).then((read) => patch(key, (g) => ({ ...g, files: { ...g.files, [i]: read } })))
    }
  }, [client, days, everyone, key, now, patch])

  useEffect(() => {
    if (!everyone) return
    const ask = `${key}:exports`
    if (asked.current.has(ask)) return
    asked.current.add(ask)
    client.query('recordingExport', 'listExports', {}).then(
      (raw) => {
        // `null`: this hub has no recording-export provider. That is an answer: nothing to list.
        const list = raw === null ? [] : NcActivityExportsAnswerSchema.parse(raw)
        patch(key, (g) => ({ ...g, exports: answered(list) }))
      },
      (err: unknown) => patch(key, (g) => ({ ...g, exports: failed(errorText(err)) })),
    )
  }, [client, everyone, key, patch])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  const span = useMemo(
    () => ({ fromMs: activityDay(now, days - 1).fromMs, toMs: now }),
    [now, days],
  )
  const reads = useMemo((): ActivityReads => {
    // The render before the reset effect runs still holds the previous generation: it is not shown.
    const g = gen.key === key ? gen : EMPTY(key, everyone)
    const history: ActivityRead<ActivityDayRead>[] = []
    const files: ActivityRead<ActivityFilesRead>[] = []
    for (let i = 0; i < days; i++) {
      history.push(g.history[i] ?? READ_PENDING)
      files.push(g.files[i] ?? READ_PENDING)
    }
    const exp = g.exports
    return {
      history,
      files,
      exports: exp.state === 'answered' ? answered(exportsInSpan(exp.data, span)) : exp,
    }
  }, [gen, key, everyone, days, span])
  return { reads, reload }
}
