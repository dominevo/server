/**
 * What a person who is not an administrator may do with each kind (planning#1600). A new kind, or a
 * new field, that would let a person type an address fails here.
 */
import { describe, expect, it } from 'vitest'
import { notifierDescriptors } from '../record-kinds.js'

/** Whether a person may add one. A kind missing here is a decision nobody took. */
const PERSON_ADDS: Readonly<Record<string, boolean>> = {
  discord: false,
  email: false,
  gotify: false,
  ntfy: true,
  pushover: true,
  telegram: true,
  webhook: false,
  whatsapp: true,
  zentik: true,
}
const ADDRESS_KEY = /url|host|server|port|header|command|sendwith|^from$/i

const kinds = notifierDescriptors().map((descriptor) => ({
  kind: descriptor.kind,
  person: descriptor.person,
  fields: new Map(
    descriptor.configSchema.sections.flatMap((section) =>
      section.fields.map((field) => [field.key, field] as const),
    ),
  ),
}))

describe('what a person may do with a notifier kind', () => {
  it('who may add which kind', () => {
    expect(
      Object.fromEntries(kinds.map(({ kind, person }) => [kind, person?.create === true])),
    ).toEqual(PERSON_ADDS)
  })

  it.each(kinds)('$kind: no address is a person’s, and no preference is a secret', (entry) => {
    const { account = [], preferences = [] } = entry.person ?? {}
    for (const key of [...account, ...preferences]) {
      const field = entry.fields.get(key)
      expect(field, key).toBeDefined()
      expect(key).not.toMatch(ADDRESS_KEY)
      expect(['instance-select', 'array', 'info']).not.toContain(field?.type)
      expect(JSON.stringify(field), key).not.toMatch(/"(inputType|format)":"url"|https?:\/\//)
    }
    for (const key of preferences) expect(entry.fields.get(key)?.type).not.toBe('password')
    // The account goes with the address: without a fixed host there is none to fill.
    if (entry.person?.create !== true) expect(account).toEqual([])
  })

  it.each(
    kinds.filter(({ person }) => person?.create === true),
  )('$kind: whatever a person must fill is theirs to fill', ({ person, fields }) => {
    const theirs = [...(person?.account ?? []), ...(person?.preferences ?? [])]
    for (const [key, field] of fields) {
      // A field shown only for a choice that is an administrator's is not asked of a person.
      if ('showWhen' in field) continue
      if ('required' in field && field.required === true && !('default' in field)) {
        expect(theirs).toContain(key)
      }
    }
  })
})
