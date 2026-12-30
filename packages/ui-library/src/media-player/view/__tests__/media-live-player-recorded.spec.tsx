import { cleanup, render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LiveSession } from '../live-session'
import { MediaLivePlayer } from '../media-live-player'
import type { TimelineNews, ViewStart } from '../timeline-news'
import { FEATURES, NOON } from './recorded-rig'
import { accepts, flush, rig } from './view-rig'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('starts where it is told, reads that once, and passes the news on', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  const view = rig({ features: () => FEATURES, onOpen: (open, socket) => accepts(open, socket) })
  const news: TimelineNews[] = []
  const sessions = new Set<LiveSession>()
  const player = (start: ViewStart): ReactElement => (
    <MediaLivePlayer
      link={view.link}
      camera={615}
      quality="low"
      start={start}
      measureLink={view.measureLink}
      onSession={(session) => void (session === null ? undefined : sessions.add(session))}
      onTimeline={(one) => void news.push(one)}
      onHandOver={view.events.handOver}
    />
  )
  const page = render(player({ kind: 'recorded', atMs: NOON }))
  await flush()
  page.rerender(player({ kind: 'recorded', atMs: NOON + 1 }))
  await flush()
  expect(view.opens().map(({ start }) => start)).toEqual([{ kind: 'recorded', atMs: NOON }])
  expect(sessions.size).toBe(1)
  expect(news).toEqual([{ kind: 'state', state: 'loading' }])
})
