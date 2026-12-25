/**
 * use-keyboard-room — the bottom padding that keeps a full-height page above the soft keyboard, and above what the
 * shell draws at the bottom when the keyboard is closed. The arithmetic is the terminal's (`terminal-keybar`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useWindowDimensions, type ViewHandle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKitBottomInset } from '@dominevo/viewer-kit'
import { resolveBarInset } from './bottom-inset.js'
import { keyBarBottomInset, windowShrink } from './terminal-keybar.js'
import { useKeyboardHeight } from './use-keyboard-height.js'

export interface KeyboardRoom {
  /** For the padded view itself: what lies under it is measured. */
  readonly ref: React.RefObject<ViewHandle | null>
  readonly onLayout: () => void
  readonly inset: number
}

export function useKeyboardRoom(): KeyboardRoom {
  const { width, height } = useWindowDimensions()
  const keyboardHeight = useKeyboardHeight()
  const safeArea = useSafeAreaInsets()
  const barInset = resolveBarInset(useKitBottomInset)
  const ref = useRef<ViewHandle | null>(null)
  const [bottomGap, setBottomGap] = useState<number | null>(null)
  const [hidden, setHidden] = useState({ w: width, h: height })
  useEffect(() => {
    if (keyboardHeight === 0) setHidden({ w: width, h: height })
  }, [keyboardHeight, width, height])
  const onLayout = useCallback((): void => {
    ref.current?.measureInWindow((_x, y, _w, tall) => {
      setBottomGap(Math.max(0, Math.round(height - (y + tall))))
    })
  }, [height])
  const inset = keyBarBottomInset({
    keyboardHeight,
    safeAreaBottom: safeArea.bottom,
    bottomGap,
    barInset,
    windowShrink: windowShrink({ hidden, current: { w: width, h: height } }),
  })
  return { ref, onLayout, inset }
}
