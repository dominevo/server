/**
 * use-artifact-checks — confirms, for the OPEN entry only, a recorded file that no loaded window holds, before
 * the detail says it is no longer available (planning#1289). Each id is asked once, at most four at a time; an
 * answer survives a refresh of the timeline. A deleted file invalidates only its own id (`forget`), and a failed
 * read is asked again only on `retry`. Until an id answered its tile is "checking", never gone.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useCapClient } from '@dominevo/viewer-kit'
import { callNcAction } from './nc-api.js'
import {
  confirmArtifact,
  NcActivityArtifactAnswerSchema,
  type ArtifactChecks,
} from './activity-model.js'
import { confirmBounded } from './artifact-confirm.js'

export interface ArtifactCheckState {
  readonly checks: ArtifactChecks
  /** Asks again the ids whose read failed. */
  readonly retry: () => void
  /** A file was deleted: its answer is dropped, so it is asked again when it is still named. */
  readonly forget: (id: string) => void
}

export function useArtifactChecks(ids: readonly string[]): ArtifactCheckState {
  const client = useCapClient()
  const [checks, setChecks] = useState<ArtifactChecks>(new Map())
  const [round, setRound] = useState(0)
  const inFlight = useRef(new Set<string>())
  const answers = useRef<ArtifactChecks>(checks)
  answers.current = checks

  const idsKey = ids.join('|')
  useEffect(() => {
    const todo = ids.filter((id) => !answers.current.has(id) && !inFlight.current.has(id))
    if (todo.length === 0) return
    for (const id of todo) inFlight.current.add(id)
    void confirmBounded(
      todo,
      (id) =>
        confirmArtifact(
          (input) => callNcAction(client, 'nc.getArtifact', input, NcActivityArtifactAnswerSchema),
          id,
        ),
      (id, check) => {
        inFlight.current.delete(id)
        setChecks((current) => new Map([...current, [id, check]]))
      },
    )
    // `ids` is read through its key: a new array of the same ids asks nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, idsKey, round])

  const retry = useCallback((): void => {
    setChecks((current) => new Map([...current].filter(([, c]) => c.state !== 'failed')))
    setRound((r) => r + 1)
  }, [])
  const forget = useCallback((id: string): void => {
    setChecks((current) => new Map([...current].filter(([k]) => k !== id)))
    setRound((r) => r + 1)
  }, [])

  return { checks, retry, forget }
}
