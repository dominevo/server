/**
 * planning#1059 phase B: active hours accept sunrise / sunset / dawn / dusk with an
 * optional minute offset; the stored window carries `between` plus a clock fallback.
 */
import { NcScheduleSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { describeSchedule, scheduleOf } from '../mcp/configure-nc-rules.js'

describe('sun-relative active hours', () => {
  it('writes between and a clock fallback, and the stored shape parses', () => {
    const schedule = scheduleOf({ from: 'sunset', to: 'sunrise+30' }, false)
    expect(schedule).not.toBeNull()
    const window = schedule?.windows[0]
    expect(window?.between).toEqual({
      from: { kind: 'sun', event: 'sunset', offsetMin: 0 },
      to: { kind: 'sun', event: 'sunrise', offsetMin: 30 },
    })
    expect(window?.startMinute).toBe(1200)
    expect(window?.endMinute).toBe(390)
    expect(NcScheduleSchema.safeParse(schedule).success).toBe(true)
  })

  it('accepts a negative offset and a mixed clock end', () => {
    const schedule = scheduleOf({ from: 'dusk-15', to: '06:00' }, false)
    expect(schedule?.windows[0]?.between?.from).toEqual({
      kind: 'sun',
      event: 'dusk',
      offsetMin: -15,
    })
  })

  it('two different specs that share a fallback minute are a valid window', () => {
    const schedule = scheduleOf({ from: 'sunset', to: '20:00' }, false)
    expect(schedule?.windows[0]?.startMinute).toBe(1200)
    expect(schedule?.windows[0]?.endMinute).toBe(1200)
    expect(schedule?.windows[0]?.between?.from.kind).toBe('sun')
  })

  it('refuses only two identical specs', () => {
    expect(scheduleOf({ from: 'sunset', to: 'sunset' }, false)).toBeNull()
    expect(scheduleOf({ from: '22:00', to: '22:00' }, false)).toBeNull()
  })

  it('a plain clock window stays clock-only', () => {
    const schedule = scheduleOf({ from: '22:00', to: '06:00' })
    expect(schedule?.windows[0]?.between).toBeUndefined()
  })

  it('describes a between window in operator words', () => {
    const schedule = scheduleOf({ from: 'sunset', to: 'sunrise+30' }, false)
    expect(describeSchedule(schedule ?? undefined)).toContain('sunset → sunrise+30')
  })
})
