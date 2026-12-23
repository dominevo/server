// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EMBED_CONFIRM_DEDUPE_MS,
  EMBED_CONFIRM_HOLD_MS,
  useHeldConfirmRequest,
} from '../embed-confirm-request'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function mount(canActuate: boolean | null, deviceId = 7) {
  return renderHook(
    (props: { canActuate: boolean | null; deviceId: number }) =>
      useHeldConfirmRequest(props.canActuate, props.deviceId),
    {
      initialProps: { canActuate, deviceId },
    },
  )
}

describe('useHeldConfirmRequest', () => {
  it('holds a request that arrived before the grant is known, and offers it once it is', () => {
    const view = mount(null)
    act(() => view.result.current.hold('unlock', 7))
    expect(view.result.current.request).toBeNull()
    view.rerender({ canActuate: true, deviceId: 7 })
    expect(view.result.current.request).toEqual({ id: 1, word: 'unlock' })
  })

  it('drops it when the session may not command the device', () => {
    const view = mount(null)
    act(() => view.result.current.hold('unlock', 7))
    view.rerender({ canActuate: false, deviceId: 7 })
    expect(view.result.current.request).toBeNull()
    view.rerender({ canActuate: true, deviceId: 7 })
    expect(view.result.current.request).toBeNull()
  })

  it('numbers each message, so a second one is a new request', () => {
    const view = mount(true)
    act(() => view.result.current.hold('unlock', 7))
    const first = view.result.current.request
    act(() => {
      vi.advanceTimersByTime(EMBED_CONFIRM_DEDUPE_MS + 1)
    })
    act(() => view.result.current.hold('unlock', 7))
    expect(first?.id).toBe(1)
    expect(view.result.current.request?.id).toBe(2)
  })

  it('lets go of a request nobody served', () => {
    const view = mount(true)
    act(() => view.result.current.hold('siren', 7))
    expect(view.result.current.request).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(EMBED_CONFIRM_HOLD_MS + 1)
    })
    expect(view.result.current.request).toBeNull()
  })

  it('does not carry a request over to another device', () => {
    const view = mount(true)
    act(() => view.result.current.hold('unlock', 7))
    view.rerender({ canActuate: true, deviceId: 8 })
    expect(view.result.current.request).toBeNull()
  })

  it('never offers a request to the first render of another device', () => {
    const seen: (number | undefined)[][] = []
    const view = renderHook(
      (props: { deviceId: number }) => {
        const held = useHeldConfirmRequest(true, props.deviceId)
        seen.push([props.deviceId, held.request?.id])
        return held
      },
      { initialProps: { deviceId: 7 } },
    )
    act(() => view.result.current.hold('unlock', 7))
    view.rerender({ deviceId: 8 })
    expect(seen.filter(([device, id]) => device === 8 && id !== undefined)).toEqual([])
  })

  it('counts the same message from window and document once, also in separate tasks', () => {
    const view = mount(true)
    act(() => view.result.current.hold('unlock', 7))
    act(() => {
      vi.advanceTimersByTime(50)
    })
    act(() => view.result.current.hold('unlock', 7))
    expect(view.result.current.request?.id).toBe(1)
    // A different word, or a later deliberate message, is a new ask.
    act(() => view.result.current.hold('siren', 7))
    expect(view.result.current.request?.id).toBe(2)
  })
})
