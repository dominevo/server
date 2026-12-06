import { describe, expect, it } from 'vitest'
import { hasFirmwareUpdate, type UpdateStatus } from '../update.cap.js'

function status(current: string | null, available: string | null): UpdateStatus {
  return {
    currentVersion: current,
    availableVersion: available,
    updatable: true,
    updateAvailable: false,
    state: null,
    inProgress: false,
  }
}

describe('hasFirmwareUpdate', () => {
  it('is true when both versions are known and differ', () => {
    expect(hasFirmwareUpdate(status('1.8.8', '1.9.0'))).toBe(true)
  })
  it('is false when the versions are equal', () => {
    expect(hasFirmwareUpdate(status('1.8.8', '1.8.8'))).toBe(false)
  })
  it('is false when the available version is 0.0.0 (no firmware file on the CCU)', () => {
    expect(hasFirmwareUpdate(status('1.8.8', '0.0.0'))).toBe(false)
  })
  it('is false when the installed version is 0.0.0', () => {
    expect(hasFirmwareUpdate(status('0.0.0', '1.9.0'))).toBe(false)
  })
  it('is false when either side is unknown', () => {
    expect(hasFirmwareUpdate(status(null, '1.9.0'))).toBe(false)
    expect(hasFirmwareUpdate(status('1.8.8', null))).toBe(false)
    expect(hasFirmwareUpdate(status(null, null))).toBe(false)
  })
})
