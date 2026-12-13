/**
 * use-keyboard-height — the soft keyboard's height over the window (0 when closed). Only iOS overlays the
 * app with it; Android resizes the window itself, so the screen needs no extra lift there and gets 0.
 */
import { useEffect, useState } from 'react'
import { Keyboard, Platform } from 'react-native'

export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0)
  useEffect(() => {
    if (Platform.OS !== 'ios') return undefined
    const show = Keyboard.addListener('keyboardWillShow', (e) => setHeight(e.endCoordinates.height))
    const hide = Keyboard.addListener('keyboardWillHide', () => setHeight(0))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return height
}
