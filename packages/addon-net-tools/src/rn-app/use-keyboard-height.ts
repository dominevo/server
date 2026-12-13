/**
 * use-keyboard-height — the soft keyboard's height (0 when closed), on both platforms. Whether the OS also
 * shrank the window is not assumed here: `terminal-keybar` subtracts the measured window shrink.
 */
import { useEffect, useState } from 'react'
import { Keyboard, Platform } from 'react-native'

export function useKeyboardHeight(): number {
  // A terminal opened with the keyboard already up never sees a show event: ask for its frame once.
  const [height, setHeight] = useState(() => Keyboard.metrics?.()?.height ?? 0)
  useEffect(() => {
    const ios = Platform.OS === 'ios'
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) =>
      setHeight(e.endCoordinates.height),
    )
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setHeight(0),
    )
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return height
}
