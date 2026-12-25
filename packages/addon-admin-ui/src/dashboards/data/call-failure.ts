/** Why a call to the hub failed: what the person is told, and whether the hub may have done it. */
import { isHubNotConnectedError } from '@dominevo/sdk'
import { fieldOf, isNotReady } from './read-errors'

export type CallFailure =
  /** The hub does not know its devices yet, and did nothing. */
  | { readonly code: 'not-ready' }
  /** The hub is away: nothing left the page, and nothing will. */
  | { readonly code: 'not-sent' }
  /** The role of the caller does not have the dashboards. */
  | { readonly code: 'no-access' }
  | { readonly code: 'hub-error'; readonly message: string }
  | { readonly code: 'no-answer' }

export function callFailureOf(error: unknown): CallFailure {
  if (isNotReady(error)) return { code: 'not-ready' }
  if (isHubNotConnectedError(error)) return { code: 'not-sent' }
  // Only an error the hub answered carries its code in `data`.
  const answered = fieldOf(fieldOf(error, 'data'), 'code')
  if (typeof answered !== 'string') return { code: 'no-answer' }
  if (answered === 'FORBIDDEN') return { code: 'no-access' }
  return { code: 'hub-error', message: error instanceof Error ? error.message : answered }
}
