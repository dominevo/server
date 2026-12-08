/**
 * LastSeen — "seen 3m ago" beside a device's online/offline indicator.
 *
 * The device-status `lastSeenAt` (ms epoch of the last time anything was heard
 * from the device). Absent or implausible means unknown: nothing renders — never
 * "0", never "1970". The relative text refreshes once a minute; the hover
 * tooltip carries the exact local date and time.
 */
import { useSyncExternalStore, type ReactElement } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { formatLastSeen } from '../../lib/format-last-seen'
import { formatLocaleDateTime } from '../../lib/format-locale'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../primitives/tooltip'

/** The relative text is minute-coarse, so one tick a minute is all it needs. */
export const LAST_SEEN_REFRESH_MS = 60_000

const subscribers = new Set<() => void>()
let tickCount = 0
let timer: ReturnType<typeof setInterval> | null = null

/** One interval for every LastSeen on the page: the first subscriber starts it, the last stops it. */
function subscribeMinute(onTick: () => void): () => void {
  subscribers.add(onTick)
  if (timer === null) {
    timer = setInterval(() => {
      tickCount += 1
      for (const notify of [...subscribers]) notify()
    }, LAST_SEEN_REFRESH_MS)
  }
  return () => {
    subscribers.delete(onTick)
    if (subscribers.size === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }
}

const minuteSnapshot = (): number => tickCount

/** Changes once a minute; re-renders the caller so Date.now() is re-read. */
function useMinuteTick(active: boolean): void {
  useSyncExternalStore(active ? subscribeMinute : noopSubscribe, minuteSnapshot, minuteSnapshot)
}

function noopSubscribe(): () => void {
  return () => undefined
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
