import type { JSX } from 'react'
import type { DeviceHistoryQueryManyEntry } from '@dominevo/types'
import { useUiText } from '../../contexts/ui-text'

export interface HistoryCutNoteProps {
  /** The answers a chart is drawn from. */
  readonly entries: readonly (DeviceHistoryQueryManyEntry | undefined)[]
}

/** Under a chart whose read was cut (`truncated`): the period starts before what is drawn. */
export function HistoryCutNote({ entries }: HistoryCutNoteProps): JSX.Element | null {
  const t = useUiText()
  if (!entries.some((e) => e?.ok === true && e.result.truncated)) return null
  return (
    <p className="mt-1 text-xs text-foreground-muted" data-testid="dc-history-cut">
      {t(
        'uiLibrary.history.cut',
        'Too many points for this period: only the most recent part is drawn.',
      )}
    </p>
  )
}
