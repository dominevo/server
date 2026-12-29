/** The guard is armed: a person's secret under a name that does not say so is reported. */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { defineRecordKinds } from '../../packages/types/src/records/record-kind.js'
import { ALLOWED, findViolations, personFieldsOf } from '../check-personal-kinds-named.js'

const FILE = 'packages/addon-x/src/record-kinds.ts'
const ABOUT = {
  class: 'config',
  writeTrigger: 'a person saves it',
  retention: { none: 'a few rows' },
} as const
const secret = z.string().meta({ secret: true })

const kinds = defineRecordKinds({
  'cloud-accounts': { schema: z.object({ userId: z.string(), apiKey: secret }), ...ABOUT },
  'personal-cloud-accounts': { schema: z.object({ userId: z.string(), apiKey: secret }), ...ABOUT },
  'house-accounts': { schema: z.object({ username: z.string(), password: secret }), ...ABOUT },
  'picked-colours': { schema: z.object({ userId: z.string(), colour: z.string() }), ...ABOUT },
  nested: {
    schema: z.object({ apiKey: secret, seats: z.array(z.object({ ownerUserId: z.string() })) }),
    ...ABOUT,
  },
})
const all = Object.values(kinds).map((kind) => ({ file: FILE, kind }))

describe('check-personal-kinds-named', () => {
  it('reports a kind that names a person and keeps a secret under any other name', () => {
    const found = findViolations(all, new Map())
    expect(found.map((line) => line.split(':')[0])).toEqual([
      `${FILE}#cloud-accounts`,
      `${FILE}#nested`,
    ])
    expect(found[1]).toContain('seats.ownerUserId')
  })

  it('takes a kind off the report for a reason, and only for one', () => {
    const only = [{ file: FILE, kind: kinds['cloud-accounts'] }]
    const key = `${FILE}#cloud-accounts`
    expect(findViolations(only, new Map([[key, 'the house pays for it']]))).toEqual([])
    expect(findViolations(only, new Map([[key, ' ']]))).toHaveLength(1)
  })

  it('reports an entry of the list that nothing needs any more', () => {
    const named = [{ file: FILE, kind: kinds['personal-cloud-accounts'] }]
    const list = new Map([[`${FILE}#personal-cloud-accounts`, 'was called something else']])
    expect(findViolations(named, list)).toEqual([expect.stringContaining('needs no entry')])
  })

  it.each([
    'userId',
    'ownerUserId',
    'personId',
    'userIds',
    'ownerId',
    'createdBy',
    'linkedByUserId',
  ])('%s says which person', (field) => {
    expect(personFieldsOf({ schema: z.object({ [field]: z.string() }) })).toEqual([field])
  })

  it.each([
    'username',
    'userAgent',
    'accountId',
    'groupId',
    'standby',
    'nearby',
  ])('%s does not', (field) => {
    expect(personFieldsOf({ schema: z.object({ [field]: z.string() }) })).toEqual([])
  })

  it('every entry of the real list has a reason', () => {
    for (const reason of ALLOWED.values()) expect(reason.length).toBeGreaterThan(20)
  })
})
