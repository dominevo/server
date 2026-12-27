/** use-paced — a text that grows, handed on at most ten times a second; whole at once when it has ended. */
import { useEffect, useRef, useState } from 'react'

export const PACE_MS = 100

export function usePaced(text: string, growing: boolean): string {
  const [shown, setShown] = useState(text)
  const drawnAt = useRef(0)
  useEffect(() => {
    if (!growing) return undefined
    const wait = Math.max(0, drawnAt.current + PACE_MS - Date.now())
    const timer = setTimeout(() => {
      drawnAt.current = Date.now()
      setShown(text)
    }, wait)
    return () => clearTimeout(timer)
  }, [text, growing])
  return growing ? shown : text
}
