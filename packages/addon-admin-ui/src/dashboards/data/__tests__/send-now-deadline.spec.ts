/** A command nobody answers is taken back without the caller naming a deadline. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { reportSdkConnectionState } from '../../../lib/connection-health'
import { sendNow } from '../../admin/send-now'

beforeEach(() => {
  reportSdkConnectionState('connected')
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

/** A hub that took the command and says nothing. */
const silent = (signal: AbortSignal): Promise<never> =>
  new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('taken back')))
  })

it('is taken back after ten seconds, and not before', async () => {
  const ended = vi.fn<(error: unknown) => void>()
  void sendNow(silent).catch(ended)
  await vi.advanceTimersByTimeAsync(9_999)
  expect(ended).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(ended).toHaveBeenCalledWith(expect.objectContaining({ message: 'taken back' }))
})
