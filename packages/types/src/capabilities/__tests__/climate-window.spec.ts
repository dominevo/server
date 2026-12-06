import { describe, expect, it } from 'vitest'
import {
  CLIMATE_WINDOW_ALERT_MINUTES_DEFAULT,
  climateWindowCapability,
  WindowAlertMinutesSchema,
} from '../climate-window.cap.js'

describe('climate-window cap', () => {
  it('window-alert-minutes defaults to 45', () => {
    expect(CLIMATE_WINDOW_ALERT_MINUTES_DEFAULT).toBe(45)
    const target = climateWindowCapability.customize.targets.find(
      (t) => t.id === 'window-alert-minutes',
    )
    expect(target?.cardinality).toBe('config')
  })

  it('rejects minutes < 1', () => {
    expect(WindowAlertMinutesSchema.safeParse(0).success).toBe(false)
    expect(WindowAlertMinutesSchema.safeParse(1).success).toBe(true)
    const input = climateWindowCapability.methods.setWindowAlertMinutes.input
    expect(input.safeParse({ deviceId: 1, minutes: 0 }).success).toBe(false)
  })
})
