import { describe, expect, it, vi } from 'vitest'
import {
  settleOverlay,
  switchShown,
  toggleSwitch,
  type SwitchOverlay,
} from '../optimistic-switch.js'

function harness(apply: () => Promise<void>) {
  let overlay: SwitchOverlay = {}
  const reload = vi.fn()
  const refused = vi.fn()
  const run = (key: string, value: boolean) =>
    toggleSwitch(key, value, {
      update: (change) => {
        overlay = change(overlay)
      },
      apply,
      reload,
      refused,
    })
  return { run, reload, refused, overlay: () => overlay }
}

describe('optimistic switch', () => {
  it('shows the held value over the server one', () => {
    expect(switchShown({ a: false }, 'a', true)).toBe(false)
    expect(switchShown({}, 'a', true)).toBe(true)
  })

  it('keeps the value after a successful write and reloads, so it does not flick back', async () => {
    const h = harness(() => Promise.resolve())
    await h.run('a', false)
    expect(h.overlay()).toEqual({ a: false })
    expect(h.reload).toHaveBeenCalledTimes(1)
    expect(h.refused).not.toHaveBeenCalled()
  })

  it('puts the old value back and says so when the hub refuses', async () => {
    const h = harness(() => Promise.reject(new Error('no')))
    await h.run('a', false)
    expect(h.overlay()).toEqual({})
    expect(h.refused).toHaveBeenCalledTimes(1)
    expect(h.reload).not.toHaveBeenCalled()
  })

  it('settles only once the server agrees, or the row is gone', () => {
    const held: SwitchOverlay = { a: false, b: true, gone: true }
    expect(settleOverlay(held, { a: true, b: true })).toEqual({ a: false })
    expect(settleOverlay({ a: false }, { a: false })).toEqual({})
  })

  it('returns the same object when nothing settles', () => {
    const held: SwitchOverlay = { a: false }
    expect(settleOverlay(held, { a: true })).toBe(held)
  })
})
