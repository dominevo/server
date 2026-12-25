/**
 * What a raise is ABOUT (planning#1597): ids of this addon, one title per notification. The send door
 * asks this addon who may see ALL of them and sends to nobody else.
 *
 * THE ONE PLACE TO SWAP: `notification-send.raise` does not have the field yet, and its schema drops
 * a key it does not know without a word (`raise-subject.spec.ts` pins that). When the capability has
 * `subject`, delete this type and use `NotificationRaiseInput`.
 */
import type { NotificationRaiseInput } from '@dominevo/types'

/** The most ids a subject may name. */
export const RAISE_SUBJECT_MAX_IDS = 50

export interface RaiseSubject {
  /** 1 to {@link RAISE_SUBJECT_MAX_IDS} ids. */
  readonly ids: readonly string[]
}

export type RaiseWithSubject = NotificationRaiseInput & { readonly subject: RaiseSubject }
