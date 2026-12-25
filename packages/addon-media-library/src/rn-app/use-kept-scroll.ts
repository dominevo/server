/**
 * use-kept-scroll — a page that is where it was when the person comes back to it. In a browser a
 * screen under the stack is not laid out, and a plain scroller loses its position with its box; a
 * native screen keeps its own, so nothing is done there.
 */
import { useEffect, useRef, type RefObject } from 'react'
import { Platform, type ScrollViewHandle } from 'react-native'
import { useIsFocused } from '@react-navigation/native'
import { useLatest } from './use-latest.js'

export interface ScrollEvent {
  readonly nativeEvent: { readonly contentOffset: { readonly y: number } }
}

export interface KeptScroll {
  readonly ref: RefObject<ScrollViewHandle | null>
  readonly onScroll: (event: ScrollEvent) => void
}

export function useKeptScroll(): KeptScroll {
  const ref = useRef<ScrollViewHandle | null>(null)
  const offset = useRef(0)
  // A page that is covered, or not yet put back, reports the zero the browser left it at.
  const listening = useRef(true)
  const focused = useIsFocused()

  useEffect(() => {
    if (Platform.OS !== 'web') return undefined
    if (!focused) {
      listening.current = false
      return undefined
    }
    if (listening.current) return undefined
    // The page has its box again only in the next frame.
    const frame = requestAnimationFrame(() => {
      ref.current?.scrollTo({ y: offset.current, animated: false })
      listening.current = true
    })
    return () => cancelAnimationFrame(frame)
  }, [focused])

  const onScroll = useLatest((event: ScrollEvent): void => {
    if (listening.current) offset.current = event.nativeEvent.contentOffset.y
  })
  return { ref, onScroll }
}
