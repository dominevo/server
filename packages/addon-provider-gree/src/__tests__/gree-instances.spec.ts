import { describe, expect, it } from 'vitest'
import { greeConnectionsEntryKind, greeRecordKinds } from '../gree-instances.js'

/**
 * Gree integrations are name-only `connections` records (D1007): the kind accepts a name and
 * nothing else the AC devices own.
 */
describe('gree integration instances', () => {
  it('the connections kind is declared and takes a name only', () => {
    expect(Object.keys(greeRecordKinds)).toEqual(['connections'])
    expect(greeConnectionsEntryKind.schema.safeParse({ name: 'Default' }).success).toBe(true)
    expect(greeConnectionsEntryKind.schema.safeParse({}).success).toBe(false)
  })
})
