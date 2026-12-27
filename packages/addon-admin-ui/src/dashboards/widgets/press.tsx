/** A press on an area that holds controls of its own: they keep theirs, only a press beside them counts. */
import { cn } from '@dominevo/ui-library'
import { type MouseEvent, type PointerEvent, type ReactNode, useRef } from 'react'

/** `.dc-dial`: a dial with two thumbs takes a press on its arc, and only its thumbs have a role. */
const CONTROLS =
  'a, button, input, select, textarea, label, summary, video, .dc-dial, [role="button"], [role="link"], [role="slider"], [role="switch"], [role="tab"], [role="checkbox"], [role="combobox"], [contenteditable="true"]'

/** Further than this, the finger dragged or scrolled something. */
const PRESS_SLOP_PX = 8

const onControl = (target: EventTarget): boolean =>
  !(target instanceof Element) || target.closest(CONTROLS) !== null

interface PressStart {
  readonly x: number
  readonly y: number
  readonly onControl: boolean
}

export interface PressHandlers {
  readonly onPointerDownCapture: (event: PointerEvent<HTMLElement>) => void
  readonly onClick: (event: MouseEvent<HTMLElement>) => void
}

/** For the element that holds the controls and a `PressTarget`. */
export function usePress(onPress: () => void): PressHandlers {
  const start = useRef<PressStart | null>(null)
  return {
    onPointerDownCapture: ({ clientX, clientY, target }) => {
      start.current = { x: clientX, y: clientY, onControl: onControl(target) }
    },
    onClick: ({ clientX, clientY, currentTarget, target }) => {
      const from = start.current
      start.current = null
      // What a widget opens over the page is not in its cell, though its presses arrive here.
      if (!(target instanceof Node && currentTarget.contains(target)) || onControl(target)) return
      // A drag ends in a click on whatever captured the pointer, not on the handle it started from.
      const dragged =
        from !== null &&
        (from.onControl || Math.hypot(clientX - from.x, clientY - from.y) > PRESS_SLOP_PX)
      if (!dragged) onPress()
    },
  }
}

export interface PressTargetProps {
  readonly label: string
  readonly onPress: () => void
  readonly className?: string
}

/** The whole area for a keyboard and a screen reader; a pointer presses the area itself. */
export function PressTarget({ label, onPress, className }: PressTargetProps): ReactNode {
  return (
    // ui-check-ok: an area without a look of its own
    <button
      type="button"
      aria-label={label}
      onClick={onPress}
      className={cn(
        'pointer-events-none absolute inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
        className,
      )}
    />
  )
}
