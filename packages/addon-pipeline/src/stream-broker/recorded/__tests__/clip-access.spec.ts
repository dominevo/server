/** What of a provider's answer reaches the player, and what of the ask reaches the provider (D1332). */
import { describe, expect, it, vi } from 'vitest'
import { type ClipCapCalls, createClipAccess } from '../clip-access.js'

const ASK = {
  ...{ deviceId: 1, clipId: 'c', provider: 'p', profile: null },
  audio: 'opus',
} as const
const ANSWER = { url: 'http://127.0.0.1:1/t', expiresAtMs: 1 }

const accessOf = (over: Partial<ClipCapCalls>) =>
  createClipAccess({
    readBytes: async () => ({ base64: '' }),
    dial: async () => ANSWER,
    options: async () => ({ rates: [1] }),
    ...over,
  })

describe('a dial from a position', () => {
  it('names the position only when there is one', async () => {
    const dial = vi.fn<ClipCapCalls['dial']>(async () => ({ ...ANSWER, startsAnywhere: true }))
    const access = accessOf({ dial })
    expect(await access.dial({ ...ASK, startMs: 5_000 })).toMatchObject({ startsAnywhere: true })
    await access.dial(ASK)
    expect(dial.mock.calls[0]?.[0]).toMatchObject({ startMs: 5_000 })
    expect(dial.mock.calls[1]?.[0]).not.toHaveProperty('startMs')
  })

  it('an older provider does not say that it can', async () => {
    expect(await accessOf({}).dial({ ...ASK, startMs: 5_000 })).not.toHaveProperty('startsAnywhere')
  })
})

it('the speeds of a provider without the method are not known, which is no error', async () => {
  const options = async (): Promise<never> => {
    throw new Error('does not implement "getPlaybackOptions"')
  }
  expect(await accessOf({ options }).rates(ASK)).toBeNull()
  expect(await accessOf({}).rates(ASK)).toEqual([1])
})
