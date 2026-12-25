/**
 * use-keyboard-overlap — how much of a view the soft keyboard covers. Measured against the view itself, so it is 0 where
 * the system already made room by shrinking the window, and nothing is counted twice.
 */
import { type RefObject, useEffect, useState } from 'react'
import { Keyboard, Platform, type ViewHandle } from 'react-native'

export function useKeyboardOverlap(view: RefObject<ViewHandle | null>): number {
  const [overlap, setOverlap] = useState(0)
  useEffect(() => {
    if (Platform.OS === 'web') return undefined
    const ios = Platform.OS === 'ios'
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (event) => {
      view.current?.measureInWindow((_x, y, _width, height) =>
        setOverlap(Math.max(0, y + height - event.endCoordinates.screenY)),
      )
    })
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setOverlap(0),
    )
    return () => {
      show.remove()
      hide.remove()
    }
  }, [view])
  return overlap
}
