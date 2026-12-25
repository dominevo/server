/**
 * media-age — the pure half of the age limits: the hub's answers, what a save sends, and the words
 * for an age. A limit that is not known (not answered, not readable) is never "no limit".
 */
import type {
  MediaAgeLimits,
  MediaAgeStep,
  MediaPersonAgeLimit,
  MediaTitleCounts,
} from '@dominevo/types'
import type { Translate } from './i18n/index.js'

export type { MediaAgeLimits, MediaAgeStep }
export type PersonAge = MediaPersonAgeLimit

export const AGE_STEPS = [0, 6, 12, 14, 16, 18] as const satisfies readonly MediaAgeStep[]

/** The limit of the person signed in. */
export interface MyAgeLimit {
  readonly maxAge: MediaAgeStep | null
  readonly showUnrated: boolean
}

type Wire = Readonly<Record<string, unknown>>
const isWire = (v: unknown): v is Wire => typeof v === 'object' && v !== null && !Array.isArray(v)
export const isAgeStep = (v: unknown): v is MediaAgeStep => AGE_STEPS.some((step) => step === v)
const isLimit = (v: unknown): v is MediaAgeStep | null => v === null || isAgeStep(v)

function parseCounts(raw: unknown): MediaTitleCounts | null {
  if (!isWire(raw) || typeof raw.movies !== 'number' || typeof raw.series !== 'number') return null
  return { movies: raw.movies, series: raw.series }
}

/** One person's row; `null` when it cannot be read. */
export function parsePersonAge(raw: unknown): PersonAge | null {
  if (!isWire(raw) || typeof raw.userId !== 'string' || typeof raw.username !== 'string')
    return null
  const { maxAge, showUnrated, unreadable } = raw
  if (!isLimit(maxAge) || typeof showUnrated !== 'boolean' || typeof unreadable !== 'boolean')
    return null
  return {
    userId: raw.userId,
    username: raw.username,
    maxAge,
    showUnrated,
    unreadable,
    sees: parseCounts(raw.sees),
  }
}

/** Everybody's limits; `null` when any row cannot be read: a person is not left out in silence. */
export function parseAgeLimits(raw: unknown): MediaAgeLimits | null {
  if (!isWire(raw) || !Array.isArray(raw.people)) return null
  const unrated = parseCounts(raw.unrated)
  const people = raw.people.flatMap((row) => parsePersonAge(row) ?? [])
  return unrated === null || people.length !== raw.people.length ? null : { people, unrated }
}

export function parseMyAgeLimit(raw: unknown): MyAgeLimit | null {
  if (!isWire(raw) || !isLimit(raw.maxAge) || typeof raw.showUnrated !== 'boolean') return null
  return { maxAge: raw.maxAge, showUnrated: raw.showUnrated }
}

/** The hub refused because the limit it stores for the person cannot be read. */
export function isUnreadableLimit(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const message: unknown = Reflect.get(error, 'message')
  return typeof message === 'string' && message.includes('age-limit-unreadable')
}

/** What the sheet shows. `maxAge: undefined`: no age chosen yet (an unreadable limit). */
export interface AgeDraft {
  readonly maxAge: MediaAgeStep | null | undefined
  readonly showUnrated: boolean
}

/** Fields of a limit: those the administrator touched, or those a save sends. */
export interface AgePatch {
  readonly maxAge?: MediaAgeStep | null
  readonly showUnrated?: boolean
}

/** The hub's row as it is now, under what was touched: an untouched field follows the hub. */
export function draftOf(person: PersonAge, touched: AgePatch): AgeDraft {
  return {
    maxAge: person.unreadable ? undefined : person.maxAge,
    showUnrated: person.showUnrated,
    ...touched,
  }
}

/** `touched` with `change` on top. A field put back to what the hub has is not touched any more. */
export function touch(person: PersonAge, touched: AgePatch, change: AgePatch): AgePatch {
  const stored = draftOf(person, {})
  const { maxAge, showUnrated } = { ...touched, ...change }
  return {
    ...(maxAge !== undefined && maxAge !== stored.maxAge ? { maxAge } : {}),
    ...(showUnrated !== undefined && showUnrated !== stored.showUnrated ? { showUnrated } : {}),
  }
}

/**
 * What a save sends: only what was touched and is another value, `null` for nothing. The row may
 * have changed since the sheet opened, and an untouched field sent back would undo that.
 */
export function agePatch(person: PersonAge, touched: AgePatch): AgePatch | null {
  const { maxAge, showUnrated } = draftOf(person, touched)
  if (maxAge === undefined) return null
  if (person.unreadable) return { maxAge, showUnrated }
  const changed = touch(person, touched, {})
  // Without a limit the switch does nothing and is not on screen.
  const patch: AgePatch =
    maxAge === null ? (changed.maxAge === undefined ? {} : { maxAge }) : changed
  return Object.keys(patch).length === 0 ? null : patch
}

/** A title's rating, also in the filter: "For everyone", "From age 12". */
export function ageLabel(t: Translate, step: MediaAgeStep): string {
  return step === 0 ? t('media.age.everyone') : t('media.age.from', { age: step })
}

/** A person's limit, the highest rating they see: "Only titles for everyone", "Up to age 12". */
export function limitLabel(t: Translate, maxAge: MediaAgeStep | null): string {
  if (maxAge === null) return t('media.age.none')
  return maxAge === 0 ? t('media.age.onlyEveryone') : t('media.age.upTo', { age: maxAge })
}

/** "41 movies and 3 series". */
export function countsLabel(t: Translate, counts: MediaTitleCounts): string {
  return t('media.age.counts', {
    movies: t('media.age.movies', { count: counts.movies }),
    series: t('media.age.series', { count: counts.series }),
  })
}

/** The words at the end of a person's row. */
export function personValue(t: Translate, person: PersonAge): string {
  return person.unreadable ? t('media.age.setAgain') : limitLabel(t, person.maxAge)
}

/** The line under a person's name; a person without a limit has none. */
export function personLine(t: Translate, person: PersonAge): string | null {
  if (person.unreadable) return t('media.age.unreadable')
  if (person.maxAge === null) return null
  return person.sees === null
    ? t('media.age.notCounted')
    : t('media.age.sees', { titles: countsLabel(t, person.sees) })
}

/** What is known of the signed-in person's own limit. `none` also stands for a hub without limits. */
export type MyAge =
  | { readonly kind: 'pending' }
  | { readonly kind: 'none' }
  | { readonly kind: 'limited'; readonly maxAge: MediaAgeStep; readonly showUnrated: boolean }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'failed' }

/** What to tell the person of titles they may be missing; `null` when there is nothing to tell. */
export function hiddenLine(t: Translate, mine: MyAge): string | null {
  switch (mine.kind) {
    case 'limited':
      return t(mine.showUnrated ? 'media.age.hidden' : 'media.age.hiddenUnrated', {
        limit: limitLabel(t, mine.maxAge),
      })
    case 'unreadable':
      return t('media.age.mineUnreadable')
    case 'failed':
      return t('media.age.mineFailed')
    case 'pending':
    case 'none':
      return null
  }
}
