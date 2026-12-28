/**
 * A cell that is a button: a tap does the one thing its device is pressed for, a long press never
 * does it. That opens the card of the device, whatever a press on the widget was set to do. A
 * keyboard has that press on its own (`PressTarget` of the cell).
 */
import { Button, cn } from '@dominevo/ui-library'
import { type PointerEvent, type ReactNode, useContext, useEffect, useRef } from 'react'
import { CellCardContext } from '../Tap'

const LONG_PRESS_MS = 500
/** Further than this, the finger scrolls the page. */
const SLOP_PX = 8

interface Held {
  readonly timer: ReturnType<typeof setTimeout>
  /** It scrolls the page, or left the cell: held long, it opens nothing either. */
  readonly moved: boolean
  readonly x: number
  readonly y: number
}

interface LongPress {
  readonly onPointerDown: (event: PointerEvent) => void
  readonly onPointerMove: (event: PointerEvent) => void
  readonly onPointerUp: () => void
  readonly onPointerCancel: () => void
  readonly onPointerLeave: () => void
  /** Whether the click that follows ends a long press, and is not a tap. */
  readonly wasLong: () => boolean
}

function useLongPress(onLongPress: (() => void) | undefined): LongPress {
  const held = useRef<Held | null>(null)
  const long = useRef(false)
  const drop = (): void => {
    if (held.current) clearTimeout(held.current.timer)
    held.current = null
  }
  useEffect(() => drop, [])
  const move = (): void => {
    if (held.current) held.current = { ...held.current, moved: true }
  }
  return {
    onPointerDown: ({ clientX, clientY, button }) => {
      drop()
      long.current = false
      if (button !== 0) return
      const timer = setTimeout(() => {
        const moved = held.current?.moved === true
        long.current = true
        held.current = null
        if (!moved) onLongPress?.()
      }, LONG_PRESS_MS)
      held.current = { timer, moved: false, x: clientX, y: clientY }
    },
    onPointerMove: ({ clientX, clientY }) => {
      const from = held.current
      if (from && Math.hypot(clientX - from.x, clientY - from.y) > SLOP_PX) move()
    },
    onPointerUp: drop,
    onPointerCancel: drop,
    onPointerLeave: move,
    wasLong: () => {
      const was = long.current
      long.current = false
      return was
    },
  }
}

export interface WholeButtonProps {
  /** What it does and to what, for a screen reader. */
  readonly label: string
  /** The background and text of its state. */
  readonly fill?: string | undefined
  readonly className?: string
  readonly disabled: boolean
  readonly onPress: () => void
  readonly children: ReactNode
}

export function WholeButton(props: WholeButtonProps): ReactNode {
  const { label, fill, className, disabled, onPress, children } = props
  const card = useContext(CellCardContext)
  const { wasLong, ...pointer } = useLongPress(card?.open)
  return (
    <Button
      type="button"
      variant="unstyled"
      aria-label={label}
      // Still pressed long while a command runs: only the tap waits.
      aria-disabled={disabled}
      {...pointer}
      onContextMenu={(event) => event.preventDefault()}
      // A keyboard and a screen reader click without a pointer.
      onClick={({ detail }) => {
        const ended = wasLong() && detail > 0
        if (!ended && !disabled) onPress()
      }}
      className={cn(
        'flex h-full w-full touch-manipulation select-none cursor-pointer rounded-2xl transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
        fill ?? 'bg-surface text-foreground hover:bg-surface-hover',
        disabled && 'cursor-default opacity-60',
        className,
      )}
    >
      {children}
    </Button>
  )
}
