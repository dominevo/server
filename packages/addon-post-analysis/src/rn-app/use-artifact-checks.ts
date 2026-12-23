/**
 * use-artifact-checks — confirms, one id at a time, a recorded file that no loaded window holds, before the
 * detail says it is no longer in the library (planning#1289). An id is asked once per reads generation;
 * until it answered the file is loading, and a failed read is unknown, never gone.
 */
import { useEffect, useRef, useState } from 'react'
import { useCapClient } from '@dominevo/viewer-kit'
import { callNcAction } from './nc-api.js'
import {
  confirmArtifact,
  NcActivityArtifactAnswerSchema,
  NO_CHECKS,
  type ArtifactChecks,
} from './activity-model.js'

export function useArtifactChecks(ids: readonly string[], generation: string): ArtifactChecks {
  const client = useCapClient()
  const [state, setState] = useState<{
    readonly generation: string
    readonly checks: ArtifactChecks
  }>({ generation, checks: NO_CHECKS })
  const asked = useRef(new Set<string>())
  const latest = useRef(generation)
  latest.current = generation

  useEffect(() => {
    asked.current = new Set()
    setState({ generation, checks: NO_CHECKS })
  }, [generation])

  const idsKey = ids.join('|')
  useEffect(() => {
    for (const id of ids) {
      if (asked.current.has(id)) continue
      asked.current.add(id)
      void confirmArtifact(
        (input) => callNcAction(client, 'nc.getArtifact', input, NcActivityArtifactAnswerSchema),
        id,
      ).then((check) => {
        if (latest.current !== generation) return
        setState((s) =>
          s.generation === generation
            ? { generation, checks: new Map([...s.checks, [id, check]]) }
            : s,
        )
      })
    }
    // `ids` is read through its key: a new array of the same ids asks nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, idsKey, generation])

  return state.generation === generation ? state.checks : NO_CHECKS
}
