/**
 * net-problem — what the person reads when something did not work: a title for the moment it happened (opening
 * a folder, uploading, pasting …), one sentence for the cause with what to do next, and the technical text kept
 * apart as the detail a "Details" line opens. Pure: the screens translate the keys.
 */

export const PROBLEM_MOMENTS = [
  'open',
  'openFile',
  'upload',
  'download',
  'share',
  'paste',
  'remove',
  'rename',
  'folder',
  'save',
  'connect',
] as const
export type ProblemMoment = (typeof PROBLEM_MOMENTS)[number]

export const PROBLEM_CAUSES = [
  'gone',
  'interrupted',
  'bridge',
  'silent',
  'signIn',
  'exists',
  'readOnly',
  'denied',
  'notText',
  'tooLarge',
  'outdated',
  'noPanel',
  /** Nobody knows whether the file was written. */
  'outcome',
  'keyUnknown',
  'keyChanged',
  'other',
] as const
export type ProblemCause = (typeof PROBLEM_CAUSES)[number]

export interface Problem {
  readonly titleKey: string
  readonly bodyKey: string
  readonly cause: ProblemCause
  /** The technical text (the reason code and what the machine said); `null` when there is none. */
  readonly detail: string | null
}

const CAUSE_OF: Readonly<Record<string, ProblemCause>> = {
  'not-found': 'gone',
  'unknown-host': 'gone',
  'unknown-share': 'gone',
  network: 'interrupted',
  'not-delivered': 'interrupted',
  'node-offline': 'bridge',
  'node-unreachable': 'bridge',
  'no-node-streams': 'bridge',
  'node-streams-unavailable': 'bridge',
  'dial-failed': 'bridge',
  'peer-never-dialled': 'bridge',
  unreachable: 'silent',
  timeout: 'silent',
  'sign-in-failed': 'signIn',
  'no-sign-in': 'signIn',
  'sign-in-unavailable': 'signIn',
  exists: 'exists',
  'read-only': 'readOnly',
  denied: 'denied',
  'not-text': 'notText',
  'too-large': 'tooLarge',
  'node-outdated': 'outdated',
  'share-unavailable': 'noPanel',
  'outcome-unknown': 'outcome',
  'host-key-unknown': 'keyUnknown',
  'host-key-changed': 'keyChanged',
}

function causeOf(reason: string | null): ProblemCause {
  if (reason === null) return 'other'
  if (/^http-5\d\d$/.test(reason)) return 'interrupted'
  return CAUSE_OF[reason] ?? 'other'
}

/** The sentence for one failure. `reason` is the named refusal when there is one; `detail` what came with it. */
export function problemOf(
  moment: ProblemMoment,
  reason: string | null,
  detail: string | null,
): Problem {
  const cause = causeOf(reason)
  const said = detail !== null && detail.trim() !== '' && detail !== reason ? detail : null
  const parts = [reason, said].filter((part): part is string => part !== null)
  return {
    titleKey: `net.problem.${moment}.title`,
    bodyKey: `net.problem.cause.${cause}`,
    cause,
    detail: parts.length === 0 ? null : parts.join(' · '),
  }
}

const NAMED = /^[a-z]+(-[a-z0-9]+)*$/

/** The reason an error carries: a status (`http-502`), a named refusal, a dropped link, or `null` (unnamed). */
export function reasonOfError(err: unknown): string | null {
  const message = err instanceof Error ? err.message : String(err)
  if (/^http-\d{3}$/.test(message)) return message
  if (/failed to fetch|network request failed|networkerror|load failed/i.test(message))
    return 'network'
  if (NAMED.test(message) && (message in CAUSE_OF || message.includes('-'))) return message
  return null
}

export interface SaidByError {
  readonly reason: string | null
  readonly detail: string | null
}
/** What an exception says: its named reason when it has one, its message as the detail otherwise. */
export function saidBy(err: unknown): SaidByError {
  const reason = reasonOfError(err)
  const message = err instanceof Error ? err.message : String(err)
  return { reason, detail: reason === null ? message : null }
}

export function problemOfError(moment: ProblemMoment, err: unknown): Problem {
  const { reason, detail } = saidBy(err)
  return problemOf(moment, reason, detail)
}
