import { describe, expect, it } from 'vitest'
import { onvifConnectionsEntryKind, onvifRecordKinds } from '../onvif-instances.js'

/**
 * ONVIF integrations are name-only `connections` records (D1007): the kind accepts a name and
 * nothing else the cameras own.
 */
describe('onvif integration instances', () => {
  it('the connections kind is declared and takes a name only', () => {
    expect(Object.keys(onvifRecordKinds)).toEqual(['connections'])
    expect(onvifConnectionsEntryKind.schema.safeParse({ name: 'Default' }).success).toBe(true)
    expect(onvifConnectionsEntryKind.schema.safeParse({}).success).toBe(false)
  })
})
