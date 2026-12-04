import { describe, expect, it } from 'vitest'
import { amcrestConnectionsEntryKind, amcrestRecordKinds } from '../amcrest-instances.js'

/**
 * Amcrest integrations are name-only `connections` records (D1007): the kind accepts a name and
 * nothing else the devices own.
 */
describe('amcrest integration instances', () => {
  it('the connections kind is declared and takes a name only', () => {
    expect(Object.keys(amcrestRecordKinds)).toEqual(['connections'])
    expect(amcrestConnectionsEntryKind.schema.safeParse({ name: 'Default' }).success).toBe(true)
    expect(amcrestConnectionsEntryKind.schema.safeParse({}).success).toBe(false)
  })
})
