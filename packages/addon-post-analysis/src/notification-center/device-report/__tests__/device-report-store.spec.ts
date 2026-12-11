import { describe, expect, it, vi } from 'vitest'
import { NcDeviceReportStore } from '../device-report-store.js'

describe('NcDeviceReportStore.disableForDevice', () => {
  it('disables only the enabled rules of that device and logs each with the device tag', async () => {
    const store = Object.create(NcDeviceReportStore.prototype) as NcDeviceReportStore
    const rules = [
      { id: 'a', name: 'A', deviceId: 5, enabled: true },
      { id: 'b', name: 'B', deviceId: 5, enabled: false },
      { id: 'c', name: 'C', deviceId: 6, enabled: true },
    ]
    const setEnabled = vi.fn(async () => undefined)
    const warn = vi.fn()
    Object.assign(store, { list: () => rules, setEnabled, logger: { warn } })
    expect(await store.disableForDevice(5)).toEqual(['a'])
    expect(setEnabled).toHaveBeenCalledTimes(1)
    expect(setEnabled).toHaveBeenCalledWith('a', false)
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: 5 } }),
    )
  })
})
