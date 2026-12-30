/** A light switched off from the list stays for a while, and then is not in it, whatever the page did. */
import { act } from '@testing-library/react'
import { renderHook } from '../../__fixtures__/in-host'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type AnsweredLists, KEPT_MS, rowsShown, usePressedRows } from '../pressed-rows'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

const row = (deviceId: number) => ({ deviceId, room: null, value: null })
const press = (deviceId: number, index: number, at: number) => ({
  widgetId: 'w',
  row: row(deviceId),
  index,
  at,
})
const T = 100_000
const idsOf = (rows: readonly { deviceId: number; pressed: boolean }[]) =>
  rows.map(({ deviceId, pressed }) => (pressed ? `${deviceId}*` : `${deviceId}`))

describe('rowsShown', () => {
  it('keeps the row in its place for five seconds after the hub left it out', () => {
    const shown = (now: number) =>
      idsOf(rowsShown([row(1), row(3)], T + 100, [press(2, 1, T)], now))
    expect(shown(T + 200)).toEqual(['1', '2*', '3'])
    expect(shown(T + KEPT_MS - 1)).toEqual(['1', '2*', '3'])
    expect(shown(T + KEPT_MS)).toEqual(['1', '3'])
  })

  it('does not bring back, from an answer older than the press, a row whose time is over', () => {
    expect(idsOf(rowsShown([row(1), row(2)], T - 1, [press(2, 1, T)], T + KEPT_MS))).toEqual(['1'])
  })

  it('shows it as any other when the hub still finds it afterwards', () => {
    const after = rowsShown([row(1), row(2)], T + 1, [press(2, 1, T)], T + KEPT_MS)
    expect(idsOf(after)).toEqual(['1', '2'])
  })

  it('keeps two in their places, in whatever order they were pressed', () => {
    const presses = [press(3, 2, T), press(1, 0, T + 10)]
    expect(idsOf(rowsShown([row(2)], T + 100, presses, T + 200))).toEqual(['1*', '2', '3*'])
  })
})

const answer = (askedAt: number, ...deviceIds: readonly number[]): readonly AnsweredLists[] => [
  {
    askedAt,
    widgets: [
      {
        kind: 'list',
        widgetId: 'w',
        rows: deviceIds.map(row),
        unit: '',
        decimals: null,
        matched: deviceIds.length,
        checked: 3,
        unread: 0,
      },
    ],
  },
]

describe('usePressedRows', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T)
  })
  afterEach(() => vi.useRealTimers())

  const open = () =>
    renderHook(({ batches }) => usePressedRows(batches), {
      initialProps: { batches: answer(T - 1, 1, 2) },
    })

  it('leaves by itself after five seconds', () => {
    const { result, rerender } = open()
    act(() => result.current.press('w', 2))
    rerender({ batches: answer(T + 100, 1) })
    expect(idsOf(result.current.rowsOf('w'))).toEqual(['1', '2*'])
    act(() => void vi.advanceTimersByTime(KEPT_MS))
    expect(idsOf(result.current.rowsOf('w'))).toEqual(['1'])
  })

  // A hidden page runs its timers late: here it runs none, and only its clock moves.
  it('is gone at the first look at a page that was hidden meanwhile, also without a new answer', () => {
    const { result } = open()
    act(() => result.current.press('w', 2))
    expect(idsOf(result.current.rowsOf('w'))).toEqual(['1', '2*'])
    const before = result.current.rowsOf
    vi.setSystemTime(T + 60_000)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    // Drawn again, not only right if somebody happens to ask.
    expect(result.current.rowsOf).not.toBe(before)
    expect(idsOf(result.current.rowsOf('w'))).toEqual(['1'])
  })

  it('is as the hub says at once when the command did not run', () => {
    const { result } = open()
    act(() => result.current.press('w', 2))
    act(() => result.current.release('w', 2))
    expect(idsOf(result.current.rowsOf('w'))).toEqual(['1', '2'])
  })
})
