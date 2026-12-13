/**
 * admin-read — the app's one way to read the hub: a cap method through the kit's query client, parsed.
 * Every section reads through `useAdminRead`, so pending, failed and answered look the same everywhere.
 */
import { useCallback, useMemo } from 'react'
import { useCapQuery, type CapQueryOpts } from '@dominevo/viewer-kit'
import type { Parser } from './parse.js'
import { readStateOf, type ReadState } from './read-model.js'

export interface AdminRead<T> {
  readonly state: ReadState<T>
  /** A fetch is in flight (the first one, or a refresh). */
  readonly fetching: boolean
  readonly reload: () => void
}

/**
 * `cap` is the tRPC router key (`serverManagement`), `input` is omitted for a method that takes none.
 * `parse` must be a stable function (module level): it is the memo key of the parsed answer.
 */
export function useAdminRead<T>(
  cap: string,
  method: string,
  input: object | undefined,
  parse: Parser<T>,
  opts?: CapQueryOpts,
): AdminRead<T> {
  const query = useCapQuery<unknown>(cap, method, input, opts)
  const { status, data, error, refetch } = query
  const state = useMemo(
    () => readStateOf({ status, data, error }, parse),
    [status, data, error, parse],
  )
  const reload = useCallback(() => {
    void refetch()
  }, [refetch])
  return { state, fetching: query.isFetching, reload }
}
