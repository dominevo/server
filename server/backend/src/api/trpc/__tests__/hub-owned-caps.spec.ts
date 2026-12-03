import { describe, expect, it } from 'vitest'
import { HUB_SERVICE_CAP_NAMES, isHubOwnedCapName } from '../server-provided-caps.js'

describe('isHubOwnedCapName (agent-main forwards these to the hub at once, planning#858)', () => {
  it('names records, served only by the hub (D881)', () => {
    expect(isHubOwnedCapName('records')).toBe(true)
  })

  it('names every hub-service cap', () => {
    for (const cap of HUB_SERVICE_CAP_NAMES) expect(isHubOwnedCapName(cap)).toBe(true)
  })

  it('does not name an ordinary addon cap', () => {
    expect(isHubOwnedCapName('detection-pipeline')).toBe(false)
  })
})
