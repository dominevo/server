/**
 * use-artifact-checks — confirms, for the OPEN entry only, a recorded file that no loaded window holds, before
 * the detail says it is no longer available (planning#1289). Each id is asked once, at most four at a time; an
 * answer survives a refresh of the timeline. A deleted file invalidates only its own id (`forget`), and a failed
 * read is asked again only on `retry`. Until an id answered its tile is "checking", never gone. A file the hub is
 * still making is the one asked for again by itself, while it is named here and the app is on screen (`artifact-making`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useCapClient, useKitFrameActive } from '@dominevo/viewer-kit'
import { callNcAction } from './nc-api.js'
import {
  confirmArtifact,
  NcActivityArtifactAnswerSchema,
  type ArtifactAnswer,
  type ArtifactChecks,
} from './artifact-files.js'
import { confirmBounded } from './artifact-confirm.js'
import { stepOf, type MakingWait } from './artifact-making.js'

export interface ArtifactCheckState {
  readonly checks: ArtifactChecks
  /** Asks again the ids whose read failed. */
  readonly retry: () => void
  /** A file was deleted: its answer is dropped, so it is asked again when it is still named. */
  readonly forget: (id: string) => void
}

export function useArtifactChecks(ids: readonly string[]): ArtifactCheckState {
  const client = useCapClient()
  const active = useKitFrameActive()
  const [checks, setChecks] = useState<ArtifactChecks>(new Map())
  const [round, setRound] = useState(0)
  const inFlight = useRef(new Set<string>())
  const answers = useRef<ArtifactChecks>(checks)
  answers.current = checks
  const waits = useRef(new Map<string, MakingWait>())
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  /** The ids that may be asked again by themselves. */
  const watched = useRef<ReadonlySet<string>>(new Set())

  const idsKey = ids.join('|')
  useEffect(() => {
    const ask = (todo: readonly string[]): void => {
      for (const id of todo) inFlight.current.add(id)
      void confirmBounded(
        todo,
        (id) =>
          confirmArtifact(
            (input) =>
              callNcAction(client, 'nc.getArtifact', input, NcActivityArtifactAnswerSchema),
            id,
          ),
        land,
      )
    }
    const askLater = (id: string, wait: MakingWait): void => {
      if (!watched.current.has(id) || timers.current.has(id)) return
      const again = (): void => {
        timers.current.delete(id)
        ask([id])
      }
      timers.current.set(id, setTimeout(again, Math.max(0, wait.nextAt - performance.now())))
    }
    const land = (id: string, answer: ArtifactAnswer): void => {
      inFlight.current.delete(id)
      const clock = { uptime: performance.now(), now: Date.now() }
      const { check, wait } = stepOf(waits.current.get(id), answer, clock)
      setChecks((current) =>
        check.state === 'making' && current.get(id)?.state === 'making'
          ? current
          : new Map([...current, [id, check]]),
      )
      if (wait === undefined) {
        waits.current.delete(id)
        return
      }
      waits.current.set(id, wait)
      askLater(id, wait)
    }

    watched.current = new Set(active ? ids : [])
    for (const id of ids) {
      const wait = waits.current.get(id)
      if (wait !== undefined && !inFlight.current.has(id)) askLater(id, wait)
    }
    ask(ids.filter((id) => !answers.current.has(id) && !inFlight.current.has(id)))
    return () => {
      watched.current = new Set()
      for (const timer of timers.current.values()) clearTimeout(timer)
      timers.current.clear()
    }
    // `ids` is read through its key: a new array of the same ids asks nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, idsKey, round, active])

  const retry = useCallback((): void => {
    setChecks((current) => new Map([...current].filter(([, c]) => c.state !== 'failed')))
    setRound((r) => r + 1)
  }, [])
  const forget = useCallback((id: string): void => {
    waits.current.delete(id)
    setChecks((current) => new Map([...current].filter(([k]) => k !== id)))
    setRound((r) => r + 1)
  }, [])

  return { checks, retry, forget }
}
