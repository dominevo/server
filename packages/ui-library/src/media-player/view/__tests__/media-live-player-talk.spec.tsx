/**
 * The talk of a view through its React component.
 *
 * Disarm (each was run): `talk` left out of the session, or `onTalk` not passed on -> it fails; no
 * `pageHidden` -> "picture in picture".
 */
import { cleanup, render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TalkNews, TalkOptions } from '../../talk'
import { talkRig } from '../../talk/__tests__/talk-rig'
import type { LiveSession } from '../live-session'
import { MediaLivePlayer } from '../media-live-player'
import { flush } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'pictureInPictureElement')
})

function muteElements(): void {
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
}

it('talks with what the page gave at the start, and passes the news on', async () => {
  muteElements()
  const { view, hub, microphone } = talkRig()
  const news: TalkNews[] = []
  const sessions = new Set<LiveSession>()
  const player = (talk: TalkOptions): ReactElement => (
    <MediaLivePlayer
      link={view.link}
      camera={615}
      quality="low"
      talk={talk}
      measureLink={view.measureLink}
      onSession={(session) => void (session === null ? undefined : sessions.add(session))}
      onTalk={(one) => void news.push(one)}
      onHandOver={view.events.handOver}
    />
  )
  const page = render(player({ askForSession: hub.ask, openMicrophone: microphone.open }))
  await flush()
  // An object made anew with each render starts no other view.
  page.rerender(player({ askForSession: hub.ask, openMicrophone: microphone.open }))
  await flush()
  const [session] = sessions
  if (session === undefined) throw new Error('no session')
  expect(sessions.size).toBe(1)
  expect(news.at(-1)).toEqual({ state: 'idle', obstacle: null })
  session.talk.start()
  await flush(400)
  session.talk.stop()
  await flush(400)
  expect(news.slice(-3).map(({ state }) => state)).toEqual(['starting', 'talking', 'ended'])
  page.unmount()
  expect(microphone.isOpen).toBe(false)
})

it('a hidden page ends the talk also while the picture goes on in picture in picture', async () => {
  muteElements()
  const { view, hub, microphone } = talkRig()
  const news: TalkNews[] = []
  const sessions: LiveSession[] = []
  const page = render(
    <MediaLivePlayer
      link={view.link}
      camera={615}
      quality="low"
      talk={{ askForSession: hub.ask, openMicrophone: microphone.open }}
      measureLink={view.measureLink}
      onSession={(session) => void (session === null ? undefined : sessions.push(session))}
      onTalk={(one) => void news.push(one)}
      onHandOver={view.events.handOver}
    />,
  )
  await flush()
  const [session] = sessions
  if (session === undefined) throw new Error('no session')
  const pictureHidden = vi.spyOn(session, 'hidden')
  session.talk.start()
  await flush(400)
  expect(news.at(-1)?.state).toBe('talking')
  const value = page.container.querySelector('video')
  Object.defineProperty(document, 'pictureInPictureElement', { value, configurable: true })
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(microphone.isOpen).toBe(false)
  expect(news.at(-1)).toMatchObject({ state: 'ended', reason: 'page-hidden' })
  expect(pictureHidden).not.toHaveBeenCalled()
  page.unmount()
})
