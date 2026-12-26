/**
 * group-problems — what the hub refused about a group, in plain words (planning#1600). Two vocabularies: the error
 * `notification-group.<code>` of a call, and the `reason` an image call answers. A word this app does not know reads
 * as "it did not work", never as the code itself.
 */
import type { Translate } from './i18n/index.js'
import { errorText } from './nc-model.js'

export const GROUP_PROBLEMS = [
  'not-found',
  'not-allowed',
  'rate-limited',
  'image-refused',
  'member-not-owned',
  'member-unverifiable',
  'limit-reached',
  'setting-refused',
] as const

/** An error of a group call: the refusal when it is one, otherwise what the error itself says. */
export function groupProblem(err: unknown, t: Translate): string {
  const text = errorText(err)
  const code = /notification-group\.([a-z-]+)/.exec(text)?.[1]
  if (code === undefined) return text
  const known = GROUP_PROBLEMS.find((name) => name === code)
  return t(`app.groups.problem.${known ?? 'other'}`)
}

/** Several reasons that ask the same of the person share one sentence. */
const IMAGE_REASONS: Readonly<Record<string, string>> = {
  'too-large': 'tooLarge',
  'result-too-large': 'tooLarge',
  empty: 'notImage',
  'not-an-image': 'notImage',
  'url-not-an-image': 'urlNotImage',
  'unsupported-format': 'format',
  'mime-mismatch': 'format',
  'too-many-for-owner': 'tooMany',
  'unknown-source': 'gone',
  'ticket-refused': 'gone',
  'media-unavailable': 'gone',
  'no-image': 'gone',
  'not-this-groups': 'gone',
  'derived-not-original': 'gone',
  'unknown-handle': 'gone',
  'not-yours': 'notYours',
  'user-required': 'notYours',
  'bad-crop': 'crop',
  'url-not-https': 'https',
  'url-invalid': 'urlInvalid',
  'url-refused-target': 'urlPrivate',
  'url-too-many-redirects': 'urlUnreachable',
  'url-unreachable': 'urlUnreachable',
  network: 'network',
  unreadable: 'unreadable',
}
export const IMAGE_REASON_KEYS = [...new Set(Object.values(IMAGE_REASONS)), 'other']

export function imageProblem(reason: string, t: Translate): string {
  return t(`app.groups.image.refused.${IMAGE_REASONS[reason] ?? 'other'}`)
}
