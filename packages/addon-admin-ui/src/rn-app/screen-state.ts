/** What a screen says of a read of the hub. "None" is said only of an answer. */
import type { KitHubConnectionStatus } from '@dominevo/viewer-kit'
import { callFailureOf } from '../dashboards/data/call-failure'
import { isNotOnThisHub } from '../dashboards/data/read-errors'
import { UnreadableAnswer } from './hub-reads'

export type ReadState = 'ready' | 'loading' | 'away' | 'no-access' | 'too-old' | 'failed'

interface Answered {
  readonly data: unknown
  readonly error: Error | null
}

export function readStateOf({ data, error }: Answered, link: KitHubConnectionStatus): ReadState {
  // Asked first: a right that was taken away also takes what was read with it.
  if (error && callFailureOf(error).code === 'no-access') return 'no-access'
  if (data !== undefined) return 'ready'
  if (link === 'offline') return 'away'
  if (!error || link === 'connecting') return 'loading'
  if (isNotOnThisHub(error)) return 'too-old'
  if (error instanceof UnreadableAnswer) return 'failed'
  const { code } = callFailureOf(error)
  return code === 'no-answer' || code === 'not-sent' ? 'away' : 'failed'
}
