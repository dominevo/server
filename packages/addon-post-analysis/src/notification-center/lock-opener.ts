/**
 * WHO OPENED THE LOCK, in one answer (planning#1683): `{{openedBy}}` and the default title of a
 * lock's opening. The lock's own user first; else the one command sent through the hub that
 * explains the opening; else how it was opened; else that it is not known. Frozen on the outbox
 * row without a language and worded from the catalog at render; a command found after the
 * row was queued replaces "how" and "not known" before it is sent. No account id, credential index
 * or token is ever part of it.
 */
import type { DevicePrincipal, DevicePrincipalMethod } from '@dominevo/types'
import { lockUserSlot, slotName } from './lock-principal-vars.js'
import type { NcTextCatalog } from './text-catalog.js'

/**
 * What the commands sent through the hub say of an opening: a person, a service or an automation
 * by name; or `not-fully-locked`, a lock that was told to lock and reports that its bolt is not
 * home. That one says nothing about who (`lock-command-cause.ts`).
 */
export type NcLockCommandBy =
  | { readonly kind: 'not-fully-locked' }
  | { readonly kind: 'named'; readonly name: string }
  | { readonly kind: 'automation' }

export type NcLockOpener =
  | NcLockCommandBy
  | { readonly kind: 'slot'; readonly slot: number }
  | { readonly kind: 'method'; readonly method: Exclude<DevicePrincipalMethod, 'unknown'> }
  | { readonly kind: 'unknown' }

export function lockOpenerOf(
  principal: DevicePrincipal | null | undefined,
  commandBy: NcLockCommandBy | undefined,
): NcLockOpener {
  const name = principal?.name?.trim() ?? ''
  if (name !== '') return { kind: 'named', name }
  const slot = lockUserSlot(principal?.userRef ?? null)
  if (slot !== null) return { kind: 'slot', slot }
  if (commandBy !== undefined) return commandBy
  const method = principal?.method ?? 'unknown'
  return method === 'unknown' ? { kind: 'unknown' } : { kind: 'method', method }
}

/** What the subject must say for its row to be a lock's opening. */
export interface NcLockOpeningFacts {
  readonly sensorKind?: string
  readonly sensorRaised?: boolean | 'neither'
  /** A notice about a lock still open is not an opening. */
  readonly sensorDwell?: unknown
  readonly lockPrincipal?: DevicePrincipal | null
}

/** The outbox field an opening freezes; nothing on any other row. */
export function frozenLockOpener(
  subject: NcLockOpeningFacts,
  commandBy?: NcLockCommandBy,
): {
  readonly lockOpener?: NcLockOpener
} {
  if (subject.sensorKind !== 'lock' || subject.sensorRaised !== true) return {}
  if (subject.sensorDwell !== undefined) return {}
  return { lockOpener: lockOpenerOf(subject.lockPrincipal, commandBy) }
}

/** `{{openedBy}}`; empty on a row that is not a lock's opening. */
export function openedByText(texts: NcTextCatalog, opener: NcLockOpener | undefined): string {
  if (opener === undefined) return ''
  switch (opener.kind) {
    case 'named':
      return opener.name
    case 'slot':
      return slotName(texts, opener.slot)
    case 'automation':
      return texts.text({ key: 'lock.opener.automation', vars: {} }).trim()
    case 'method':
      return texts.text({ key: `lock.method.${opener.method}`, vars: {} }).trim()
    case 'not-fully-locked':
    case 'unknown':
      return texts.text({ key: 'lock.opener.unknown', vars: {} }).trim()
  }
}

/** The default title: by whom, how, that it is not known, or that it is not fully locked. */
export function lockOpenedTitleKey(opener: NcLockOpener): string {
  if (opener.kind === 'not-fully-locked') return 'lock.not-fully-locked.title'
  if (opener.kind === 'method') return `lock.opened.${opener.method}.title`
  return opener.kind === 'unknown' ? 'lock.opened.unknown.title' : 'lock.opened.by.title'
}
