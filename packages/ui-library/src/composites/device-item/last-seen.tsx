/**
 * LastSeen — "seen 3m ago" beside a device's online/offline indicator.
 *
 * The device-status `lastSeenAt` (ms epoch of the last time anything was heard
 * from the device). Absent or implausible means unknown: nothing renders — never
 * "0", never "1970". The relative text refreshes once a minute; the hover
 * tooltip carries the exact local date and time.
 */
import { useEffect, useState, type ReactElement } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { formatLastSeen } from '../../lib/format-last-seen'
import { formatLocaleDateTime } from '../../lib/format-locale'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../primitives/tooltip'

/** The relative text is minute-coarse, so one tick a minute is all it needs. */
export const LAST_SEEN_REFRESH_MS = 60_000

/** A counter that changes once a minute; re-renders the caller so Date.now() is re-read. */
function useMinuteTick(active: boolean): void {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!active) return undefined
    const handle = setInterval(() => setTick((n) => n + 1), LAST_SEEN_REFRESH_MS)
    return () => clearInterval(handle)
  }, [active])
}

export interface LastSeenProps {
  /** Ms epoch of the last time the device was heard from; absent = unknown. */
  readonly lastSeenAt?: number | null | undefined
  /** Only the relative time ("3m ago"), for a place whose header already says "Last seen". */
  readonly bare?: boolean
  readonly className?: string
}

export function LastSeen({
  lastSeenAt,
  bare = false,
  className,
}: LastSeenProps): ReactElement | null {
  const t = useUiText()
  const relative = formatLastSeen(lastSeenAt, t)
  useMinuteTick(relative !== null)
  if (relative === null || lastSeenAt === null || lastSeenAt === undefined) return null
  return (
    <Tooltip className="inline-block shrink-0">
      <TooltipTrigger
        className={cn('whitespace-nowrap text-caption text-foreground-subtle', className)}
        data-testid="last-seen"
      >
        {bare ? relative : t('uiLibrary.lastSeen.seen', 'seen {{when}}', { when: relative })}
      </TooltipTrigger>
      <TooltipContent>{formatLocaleDateTime(lastSeenAt)}</TooltipContent>
    </Tooltip>
  )
}
