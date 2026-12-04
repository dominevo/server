import { describe, expect, it } from 'vitest'
import { hikvisionConnectionsEntryKind, hikvisionRecordKinds } from '../hikvision-instances.js'

/**
 * Hikvision integrations are name-only `connections` records (D1007): the kind accepts a name and
 * nothing else the devices own.
 */
describe('hikvision integration instances', () => {
  it('the connections kind is declared and takes a name only', () => {
    expect(Object.keys(hikvisionRecordKinds)).toEqual(['connections'])
    expect(hikvisionConnectionsEntryKind.schema.safeParse({ name: 'Default' }).success).toBe(true)
    expect(hikvisionConnectionsEntryKind.schema.safeParse({}).success).toBe(false)
  })
})
