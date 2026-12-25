/** use-follow — the scroller stays at the end while the answer grows, unless the person scrolled up. */
import { type RefObject, useCallback, useRef } from 'react'
import type { ScrollEvent, ScrollViewHandle } from 'react-native'
import { FOLLOWING, nextFollow, shiftFollow } from './chat-follow.js'

export interface FollowScroll {
  readonly ref: RefObject<ScrollViewHandle | null>
  readonly onScroll: (event: ScrollEvent) => void
  /** The content or the room for it changed. */
  readonly onResize: () => void
  /** The person sent something: back to the end, wherever they were. */
  readonly resume: () => void
  /** So much came in above. Called before the frame is drawn, so that nothing is seen moving. */
  readonly shift: (by: number) => void
}

export function useFollow(): FollowScroll {
  const ref = useRef<ScrollViewHandle | null>(null)
  const follow = useRef(FOLLOWING)
  const onScroll = useCallback(({ nativeEvent }: ScrollEvent) => {
    follow.current = nextFollow(follow.current, {
      offset: nativeEvent.contentOffset.y,
      viewport: nativeEvent.layoutMeasurement.height,
      content: nativeEvent.contentSize.height,
    })
  }, [])
  const onResize = useCallback(() => {
    if (follow.current.following) ref.current?.scrollToEnd({ animated: false })
  }, [])
  const resume = useCallback(() => {
    follow.current = FOLLOWING
    ref.current?.scrollToEnd({ animated: false })
  }, [])
  const shift = useCallback((by: number) => {
    // A browser keeps the place by itself unless it is at the very top; the offset known here is then the old one.
    if (Math.abs(by) < 1) return
    follow.current = shiftFollow(follow.current, by)
    ref.current?.scrollTo({ y: follow.current.offset, animated: false })
  }, [])
  return { ref, onScroll, onResize, resume, shift }
}
