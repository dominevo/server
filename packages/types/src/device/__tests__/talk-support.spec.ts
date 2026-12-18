import { describe, expect, it } from 'vitest'
import { hasIntercomBinding, INTERCOM_CAP } from '../talk-support.js'

describe('hasIntercomBinding', () => {
  it('is true only for a camera bound to the intercom capability', () => {
    expect(hasIntercomBinding(['snapshot', INTERCOM_CAP])).toBe(true)
    expect(hasIntercomBinding(['snapshot', 'ptz'])).toBe(false)
    expect(hasIntercomBinding([])).toBe(false)
  })
})
