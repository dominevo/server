/**
 * Disarm: the check in `take` after its first `await` -> "of two that ask together"; no `until` check
 * -> "is refused"; `release` without comparing the holder -> "a late release".
 */
import { describe, expect, it, vi } from 'vitest'
import {
  isSpeakerBusy,
  SPEAKER_FIRST_SOUND_MS,
  SPEAKER_QUIET_MS,
  SPEAKER_START_MS,
  SPEAKER_BUSY_CODE,
  SpeakerBusyError,
  SpeakerHold,
} from '../speaker-hold.js'

function rig() {
  let at = 1_000
  const hold = new SpeakerHold(() => at)
  const pass = (ms: number): void => {
    at += ms
  }
  return { hold, pass }
}
const nothing = async (): Promise<void> => {}

describe('a speaker has one talker', () => {
  it('the second is refused while the first is heard, and the first is not ended', async () => {
    const { hold, pass } = rig()
    const end = vi.fn(nothing)
    const first = await hold.take(end)
    first.opened()
    for (let i = 0; i < 20; i += 1) {
      pass(SPEAKER_QUIET_MS - 1)
      first.heard()
      await expect(hold.take(nothing)).rejects.toBeInstanceOf(SpeakerBusyError)
    }
    expect(end).not.toHaveBeenCalled()
  })

  it('of two that ask together one gets it', async () => {
    const { hold } = rig()
    const asked = await Promise.allSettled([hold.take(nothing), hold.take(nothing)])
    expect(asked.map((one) => one.status)).toEqual(['fulfilled', 'rejected'])
  })

  it('is free at once after the release', async () => {
    const { hold } = rig()
    const first = await hold.take(nothing)
    first.release()
    await expect(hold.take(nothing)).resolves.toBeDefined()
  })

  it.each([
    ['that is still opening', SPEAKER_START_MS, false],
    ['nobody heard yet', SPEAKER_FIRST_SOUND_MS, true],
  ] as const)('a holder %s keeps it for a while, then it is ended first', async (_n, ms, open) => {
    const { hold, pass } = rig()
    const order: string[] = []
    const first = await hold.take(async () => void order.push('first ended'))
    if (open) first.opened()
    pass(ms - 1)
    await expect(hold.take(nothing)).rejects.toThrow()
    pass(1)
    await hold.take(nothing)
    order.push('second begins')
    expect(order).toEqual(['first ended', 'second begins'])
  })

  it('a late release of a replaced holder does not free the speaker of the next', async () => {
    const { hold, pass } = rig()
    const first = await hold.take(nothing)
    pass(SPEAKER_START_MS)
    await hold.take(nothing)
    expect(first.held()).toBe(false)
    expect(first.release()).toBe(false)
    await expect(hold.take(nothing)).rejects.toBeInstanceOf(SpeakerBusyError)
  })

  it('an end that fails or hangs does not keep the speaker', async () => {
    vi.useFakeTimers()
    try {
      const { hold, pass } = rig()
      await hold.take(() => Promise.reject(new Error('gone')))
      pass(SPEAKER_START_MS)
      await hold.take(() => new Promise(() => {}))
      pass(SPEAKER_START_MS)
      const third = hold.take(nothing)
      await vi.advanceTimersByTimeAsync(5_000)
      await expect(third).resolves.toBeDefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('is recognised by its code, in whatever words and wherever the answer has it', () => {
    const i18n = { code: SPEAKER_BUSY_CODE }
    const answered = Object.assign(new Error('Qualcuno sta parlando'), { data: { i18n } })
    const peer = Object.assign(new Error('x'), { i18nCode: SPEAKER_BUSY_CODE })
    expect([new SpeakerBusyError(), answered, peer].map(isSpeakerBusy)).toEqual([true, true, true])
    const other = Object.assign(new Error('x'), { data: { i18n: { code: 'intercom.other' } } })
    expect(isSpeakerBusy(other)).toBe(false)
  })

  it('is recognised after it crossed a process, where only the message is left', () => {
    expect(isSpeakerBusy(new Error(`rpc failed: ${new SpeakerBusyError().message}`))).toBe(true)
    expect(isSpeakerBusy(new Error('camera is busy'))).toBe(false)
  })
})
