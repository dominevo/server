/** What a page hears of its track it may answer at once, in the middle of a change. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LentSound, SoundNotLent, SoundTrackNews } from '../sound-track-news'
import { begun, type Studio } from './sound-track-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const CLOSED = { ok: false, reason: 'view-closed' } as const
const ENDED = { kind: 'ended', reason: 'view-closed' } as const

const asksAgain = (made: Studio): LentSound | SoundNotLent =>
  made.view.session.askForSoundTrack(() => undefined)

describe('a page that asks again when it hears of the end of the view', () => {
  it('of its track gets none: nothing outlives the view', async () => {
    const made = await begun()
    const { session } = made.view
    const answers: (LentSound | SoundNotLent | string)[] = []
    const lent = session.askForSoundTrack(({ kind }) => {
      if (kind === 'ended') answers.push(session.soundTrackOutlook, asksAgain(made))
    })
    await made.goesOn(1_000)
    session.close()
    expect(lent.ok).toBe(true)
    expect(answers).toEqual(['view-closed', CLOSED])
    expect(made.made()).toBe(1)
    expect(made.studio.state).toBe('closed')
  })

  it('of its sound gets none either', async () => {
    const made = await begun({ isMuted: false })
    const { session } = made.view
    const answers: (LentSound | SoundNotLent | string)[] = []
    made.view.events.sound.mockImplementation(({ state }) => {
      if (state === 'ended') answers.push(session.soundTrackOutlook, asksAgain(made))
    })
    session.close()
    expect(answers).toEqual(['view-closed', CLOSED])
    expect(made.made()).toBe(0)
  })

  it('of the browser gets another one', async () => {
    const made = await begun()
    const { session } = made.view
    const answers: (LentSound | SoundNotLent)[] = []
    session.askForSoundTrack(({ kind }) => {
      if (kind === 'ended') answers.push(asksAgain(made))
    })
    await made.goesOn(1_000)
    made.studio.is('closed')
    expect(answers).toMatchObject([{ ok: true }])
    expect(made.made()).toBe(2)
  })
})

describe('of two who asked, the first', () => {
  /** @param does when the first one hears that there is sound. */
  async function two(does: (made: Studio, second: LentSound) => void): Promise<SoundTrackNews[]> {
    const made = await begun()
    const news: SoundTrackNews[] = []
    const answer = made.view.session.askForSoundTrack(({ kind }) => {
      if (kind === 'sounding') does(made, second)
    })
    const second = made.borrows(news)
    expect(answer.ok).toBe(true)
    await made.goesOn(1_000)
    return news
  }

  it('closes the view: the end is the last word for the other', async () => {
    const news = await two(({ view }) => view.session.close())
    expect(news).toEqual([{ kind: 'silent', reason: 'waiting' }, ENDED])
  })

  it('gives back that of the other, which hears nothing more', async () => {
    const news = await two((_, second) => second.giveBack())
    expect(news).toEqual([{ kind: 'silent', reason: 'waiting' }])
  })

  it('changes what is so: the other hears what is so now, and nothing after it', async () => {
    const news = await two(({ view }) => {
      const refused = { command: 'setAudio', reason: 'not-found', fallback: false } as const
      view.hub.last().say({ t: 'refused', stream: 1, ...refused })
    })
    expect(news).toEqual([
      { kind: 'silent', reason: 'waiting' },
      { kind: 'silent', reason: 'no-right' },
    ])
  })
})
