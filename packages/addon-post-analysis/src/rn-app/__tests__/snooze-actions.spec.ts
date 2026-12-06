import { describe, expect, it, vi } from 'vitest'
import { endSnooze, openSnooze } from '../snooze-actions.js'

describe('snooze actions', () => {
  it('End now cancels that snooze, then reloads', async () => {
    const send = vi.fn(() => Promise.resolve({ ok: true }))
    const reload = vi.fn()
    await endSnooze('s9', { send, reload })
    expect(send).toHaveBeenCalledWith('nc.cancelSnooze', { snoozeId: 's9' })
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload when the hub refused', async () => {
    const reload = vi.fn()
    await endSnooze('s9', { send: () => Promise.resolve(null), reload })
    expect(reload).not.toHaveBeenCalled()
  })

  it('builds createSnooze from the chosen options, then closes', async () => {
    const send = vi.fn(() => Promise.resolve({ ok: true }))
    const onOpened = vi.fn()
    const setBusy = vi.fn()
    await openSnooze(
      { scope: 'device', ruleId: 'r1', deviceId: 7, global: true, classes: ['person'] },
      60,
      { send, setBusy, onOpened },
    )
    expect(send).toHaveBeenCalledWith('nc.createSnooze', {
      snooze: {
        scope: 'device',
        deviceId: 7,
        durationMinutes: 60,
        global: true,
        classes: ['person'],
      },
    })
    expect(onOpened).toHaveBeenCalledTimes(1)
    expect(setBusy.mock.calls).toEqual([[true], [false]])
  })

  it('keeps the composer open when the hub refused', async () => {
    const onOpened = vi.fn()
    const setBusy = vi.fn()
    await openSnooze({ scope: 'all', ruleId: null, deviceId: null }, 30, {
      send: () => Promise.resolve(null),
      setBusy,
      onOpened,
    })
    expect(onOpened).not.toHaveBeenCalled()
    expect(setBusy).toHaveBeenLastCalledWith(false)
  })
})
