/**
 * use-letter-drag — a finger on the letter index (planning#1800): it picks the letter under it as it
 * slides, and asks for that letter's titles only when it leaves or rests, so a fast slide does not
 * read a list for every letter it passes.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  PanResponder,
  type GestureResponderHandlers,
  type GestureResponderEvent,
  type ViewHandle,
} from 'react-native'
import { haptics } from '@dominevo/viewer-kit'
import type { MediaBrowseLetter } from './media-browse.js'

/** How long a finger rests on a letter before the list goes there. */
const LETTER_REST_MS = 250
export const LETTER_MIN_HEIGHT = 14
export const LETTER_MAX_HEIGHT = 28

interface RailBox {
  /** From the top of the page, as a touch's `pageY` is. */
  readonly top: number
  readonly height: number
}

interface Finger {
  y: number | null
  /** The letter under it; `null` until it reached the letters. */
  entry: MediaBrowseLetter | null
  /** The cursor this gesture last asked for. */
  picked: string | null
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * The letter at a height of the page. The letters share the rail's height between their smallest
 * and largest size and stand together in its middle. A finger that starts on the empty rail picks
 * nothing; one that slid off the letters stays on the end one.
 */
function letterAt(
  letters: readonly MediaBrowseLetter[],
  box: RailBox,
  y: number,
  sliding: boolean,
): MediaBrowseLetter | null {
  if (letters.length === 0) return null
  const slot = Math.min(LETTER_MAX_HEIGHT, Math.max(LETTER_MIN_HEIGHT, box.height / letters.length))
  const first = box.top + (box.height - slot * letters.length) / 2
  const index = Math.floor((y - first) / slot)
  if (!sliding && (index < 0 || index >= letters.length)) return null
  return letters[Math.min(letters.length - 1, Math.max(0, index))] ?? null
}

export interface LetterDrag {
  readonly rail: RefObject<ViewHandle | null>
  readonly handlers: GestureResponderHandlers
  /** The letter under the finger, while it is down. */
  readonly held: MediaBrowseLetter | null
  readonly measure: () => void
  /** A press that did not come from the finger: a screen reader, a keyboard. */
  readonly press: (entry: MediaBrowseLetter) => void
}

export function useLetterDrag(
  letters: readonly MediaBrowseLetter[],
  onPick: (letter: MediaBrowseLetter) => void,
): LetterDrag {
  const [held, setHeld] = useState<MediaBrowseLetter | null>(null)
  const rail = useRef<ViewHandle>(null)
  const latest = useRef({ letters, onPick })
  latest.current = { letters, onPick }

  const drag = useMemo(() => {
    const finger: Finger = { y: null, entry: null, picked: null, timer: null }
    let box: RailBox | null = null
    /** The letter a release just picked: a browser sends a click for it too. */
    let released: string | null = null

    const rest = (): void => {
      if (finger.timer !== null) clearTimeout(finger.timer)
      finger.timer = null
    }
    const pick = (entry: MediaBrowseLetter): void => {
      if (entry.cursor === finger.picked) return
      finger.picked = entry.cursor
      latest.current.onPick(entry)
    }
    const follow = (): void => {
      if (finger.y === null || box === null) return
      const entry = letterAt(latest.current.letters, box, finger.y, finger.entry !== null)
      if (entry === null || entry.letter === finger.entry?.letter) return
      finger.entry = entry
      rest()
      finger.timer = setTimeout(() => pick(entry), LETTER_REST_MS)
      haptics.tap()
      setHeld(entry)
    }
    const measure = (): void => {
      rail.current?.measure((_x, _y, _width, height, _pageX, top) => {
        box = { top, height }
        follow()
      })
    }
    const stop = (): void => {
      rest()
      finger.y = null
      finger.entry = null
      setHeld(null)
    }
    const responder = PanResponder.create({
      // The finger is the rail's, not the letter's under it: a slide leaves that letter.
      onStartShouldSetPanResponderCapture: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e: GestureResponderEvent) => {
        finger.y = e.nativeEvent.pageY
        finger.entry = null
        finger.picked = null
        follow()
        // The rail may have moved since it was laid out.
        measure()
      },
      onPanResponderMove: (e: GestureResponderEvent) => {
        finger.y = e.nativeEvent.pageY
        follow()
      },
      onPanResponderRelease: () => {
        const entry = finger.entry
        if (entry !== null) {
          pick(entry)
          released = entry.cursor
          setTimeout(() => {
            released = null
          }, 0)
        }
        stop()
      },
      onPanResponderTerminate: stop,
    })
    const press = (entry: MediaBrowseLetter): void => {
      if (entry.cursor === released) return
      haptics.tap()
      latest.current.onPick(entry)
    }
    return { handlers: responder.panHandlers, measure, press, rest }
  }, [])

  useEffect(() => drag.rest, [drag])

  return { rail, held, handlers: drag.handlers, measure: drag.measure, press: drag.press }
}
