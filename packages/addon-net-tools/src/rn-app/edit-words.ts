/**
 * edit-words — which sentence the editor says and when: the line beside Save, the choices when the file changed on
 * the machine, and what a save that did not work means. Pure: the screens translate the keys.
 */
import {
  isUncertain,
  type EditConflict,
  type EditProblem,
  type ReadyEdit,
  type StandingFile,
} from './edit-store.js'
import type { LostAccess } from './edit-wire.js'
import { problemOf, type Problem } from './net-problem.js'

/** The line beside Save. */
export function saveLineKey(state: ReadyEdit): string {
  if (state.busy) return state.reading ? 'net.edit.bar.reading' : 'net.edit.bar.busy'
  if (state.draft !== state.base) return 'net.edit.bar.dirty'
  if (isUncertain(state)) return 'net.edit.bar.uncertain'
  if (state.note === null) return 'net.edit.bar.clean'
  return state.note.how === 'copied' ? 'net.edit.bar.copied' : 'net.edit.bar.saved'
}

const LOST_KEYS: Readonly<Record<LostAccess, string>> = {
  owner: 'net.lost.owner',
  group: 'net.lost.group',
  'owner-and-group': 'net.lost.both',
  someone: 'net.lost.someone',
}
export const lostAccessKey = (lost: LostAccess): string => LOST_KEYS[lost]

export type ConflictChoice = 'copy' | 'create' | 'reload' | 'overwrite'

/** What can be done about a file that changed, in the order shown. */
export function conflictChoices({ current }: EditConflict): readonly ConflictChoice[] {
  if (current === null) return ['copy', 'create']
  // No hash: what stands there can no longer be edited as text, so there is no version to write over.
  return current.sha256 === null ? ['copy', 'reload'] : ['copy', 'reload', 'overwrite']
}

const sameDay = (a: number, b: number): boolean =>
  new Date(a).toDateString() === new Date(b).toDateString()

/** When the version on the machine was saved: a time today, a date before, or `null` when it did not say. */
export function savedWhen(
  current: StandingFile,
  now: number,
  language: string,
): { readonly form: 'time' | 'date'; readonly text: string } | null {
  const at = current.modifiedAt
  if (at === null) return null
  const form = sameDay(at, now) ? 'time' : 'date'
  const style: Intl.DateTimeFormatOptions =
    form === 'time' ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' }
  return { form, text: new Intl.DateTimeFormat(language, style).format(at) }
}

const WHEN_KEYS = {
  reloadHint: {
    time: 'net.conflict.reloadHint.time',
    date: 'net.conflict.reloadHint.date',
    unknown: 'net.conflict.reloadHint.unknown',
  },
  overwriteMessage: {
    time: 'net.conflict.overwriteMessage.time',
    date: 'net.conflict.overwriteMessage.date',
    unknown: 'net.conflict.overwriteMessage.unknown',
  },
} as const

/** The key of a sentence that names when a version was saved, in its three forms. */
export function whenKey(
  sentence: keyof typeof WHEN_KEYS,
  when: ReturnType<typeof savedWhen>,
): string {
  return WHEN_KEYS[sentence][when === null ? 'unknown' : when.form]
}

export interface EditProblemWords extends Problem {
  /** The draft is still on the screen. */
  readonly noteKey: string
  /** Show the technical text at once: it says where the whole texts are. */
  readonly openDetail: boolean
  /** A copy beside the file can still work. */
  readonly offerCopy: boolean
}

export function editProblemWords(problem: EditProblem): EditProblemWords {
  const { kind, reason, detail } = problem
  if (kind === 'unknown')
    return {
      titleKey: 'net.problem.outcome.title',
      bodyKey: 'net.problem.cause.outcome',
      cause: 'outcome',
      detail,
      noteKey: 'net.edit.stillHere',
      openDetail: true,
      offerCopy: false,
    }
  if (kind === 'unchecked')
    return {
      ...problemOf('openFile', reason, detail),
      titleKey: 'net.problem.outcome.title',
      noteKey: 'net.edit.stillHere',
      openDetail: false,
      offerCopy: true,
    }
  const words = problemOf(kind === 'reload' ? 'openFile' : 'save', reason, detail)
  return {
    ...words,
    ...(words.cause === 'denied' && kind === 'refused'
      ? { bodyKey: 'net.problem.cause.deniedWrite' }
      : {}),
    noteKey: 'net.edit.stillHere',
    openDetail: false,
    offerCopy: kind === 'refused' && words.cause === 'denied',
  }
}
