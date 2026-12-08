import { describe, expect, it, vi } from 'vitest'
import { createShellNotifier, noticeMenuLabel } from '../shell-notice'

describe('shell notifier', () => {
  it('logs, shows, records and redraws, without blocking', () => {
    const log = vi.fn()
    const show = vi.fn()
    const onChange = vi.fn()
    const n = createShellNotifier({ log, show, onChange, now: () => 5 })
    n.notify('Update ready', 'v1.2.3')
    expect(show).toHaveBeenCalledWith('Update ready', 'v1.2.3')
    expect(log).toHaveBeenCalledWith('[notice] Update ready: v1.2.3')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(n.last()).toEqual({ title: 'Update ready', body: 'v1.2.3', at: 5 })
  })

  it('survives a failing system notification and still records the notice', () => {
    const log = vi.fn()
    const n = createShellNotifier({
      log,
      show: () => {
        throw new Error('no notification service')
      },
      onChange: vi.fn(),
    })
    n.notify('Start failed', 'boom')
    expect(n.last()?.body).toBe('boom')
    expect(log).toHaveBeenCalledWith('[notice] system notification failed: no notification service')
  })

  it('bounds the tray label', () => {
    const label = noticeMenuLabel({ title: 'T', body: 'x'.repeat(300), at: 0 })
    expect(label.length).toBe(90)
  })
})
