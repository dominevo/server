/**
 * What is still to be removed of a deleted person (planning#1699). Declared on its OWN, never folded
 * into `localAuthRecordKinds` (the phase-6 adoption set), the same way `sharing-grants` is.
 */
import { type DefinedRecordKind, defineRecordKinds } from '@dominevo/types'
import { z } from 'zod'
import type { IsolatedRecordKinds } from '../records-isolated.js'

/** The record id is the id the person had. */
export type PersonRemovalBody = {
  /** The names of the steps that have not ended. */
  readonly left: readonly string[]
  readonly since: number
}
const _personRemovalBody: z.ZodType<PersonRemovalBody> = z.object({
  left: z.array(z.string().min(1).max(64)).max(64),
  since: z.number().int(),
})

const _personRemovalRecordKinds = defineRecordKinds({
  'person-removals': {
    schema: _personRemovalBody,
    class: 'config',
    writeTrigger:
      'an administrator deletes a person, and each time what is left of them is retried',
    device: 'none',
    at: 'none',
    indexes: [],
    retention: { none: 'a row goes when nothing of its person is left' },
    maxDataBytes: 8 * 1024,
  },
}) satisfies IsolatedRecordKinds

export type PersonRemovalRecordKindsMap = {
  readonly 'person-removals': DefinedRecordKind<z.ZodType<PersonRemovalBody>>
}

export const personRemovalRecordKinds: PersonRemovalRecordKindsMap = _personRemovalRecordKinds
