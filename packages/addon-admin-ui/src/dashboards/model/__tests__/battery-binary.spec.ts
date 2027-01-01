import { BINARY_BATTERY_LOW_BELOW } from '@dominevo/ui-library'
import { describe, expect, it } from 'vitest'
import { BINARY_LOW_BELOW } from '../battery'

describe('a source that only says low or normal', () => {
  it('is low under the same level in the app as in the library', () => {
    expect(BINARY_LOW_BELOW).toBe(BINARY_BATTERY_LOW_BELOW)
  })
})
