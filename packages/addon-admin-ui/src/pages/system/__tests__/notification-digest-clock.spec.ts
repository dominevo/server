import { describe, expect, it } from 'vitest'
import { minutesToHhmm } from '../notification-digest.helpers'

describe('digest schedule clock', () => {
  it('the end of the day (1440) reads as 00:00, matching the schedule editor', () => {
    expect(minutesToHhmm(1440)).toBe('00:00')
    expect(minutesToHhmm(1439)).toBe('23:59')
  })
})
