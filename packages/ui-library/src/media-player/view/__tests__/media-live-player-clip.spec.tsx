import { cleanup, render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HubLink } from '../../connection'
import type { ClipNews } from '../clip-news'
import type { LiveSession } from '../live-session'
import { MediaLivePlayer } from '../media-live-player'
import type { ViewStart } from '../timeline-news'
import { CLIP, clipRig } from './clip-hub'
import { flush } from './view-rig'

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('opens the clip it starts in once, whatever the page does with its props', async () => {
  const view = clipRig({ hub: { openMs: 5_000 } })
  const other = clipRig()
  const news: ClipNews[] = []
  const sessions: LiveSession[] = []
  const player = (link: HubLink, start: ViewStart, reconnectSignal = 0): ReactElement => (
    <MediaLivePlayer
      link={link}
      camera={615}
      quality="low"
      start={start}
      reconnectSignal={reconnectSignal}
      measureLink={view.measureLink}
      onSession={(session) => void (session === null ? undefined : sessions.push(session))}
      onClip={(one) => void news.push(one)}
      onHandOver={view.events.handOver}
    />
  )
  const page = render(player(view.link, { kind: 'clip', ...CLIP }))
  await flush()
  expect(view.clips.dials).toBe(1)
  expect(news).toEqual([{ kind: 'state', state: 'opening' }])
  page.rerender(player(view.link, { kind: 'clip', ...CLIP }, 1))
  await flush(1_000)
  expect(view.clips.dials).toBe(1)
  // Another connection makes the view anew, and asking for the clip again is up to a person.
  page.rerender(player(other.link, { kind: 'clip', ...CLIP }, 1))
  await flush(1_000)
  expect(view.clips.dials + other.clips.dials).toBe(1)
  expect(news.at(-1)).toMatchObject({ kind: 'over', reason: 'not-asked' })
  sessions.at(-1)?.clip.open(CLIP)
  await flush(1_000)
  expect(other.clips.dials).toBe(1)
})
