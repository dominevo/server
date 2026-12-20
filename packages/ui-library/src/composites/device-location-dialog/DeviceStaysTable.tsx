/**
 * The stays of a personal device in a window (`personal-device-app.listStays`), one row per place
 * it held still: where (the address, or "Unknown location" with the coordinates beneath), and when
 * ("Yesterday 22:10 – 07:40"; a stay that is still going reads "Since ..." with a Now badge). A row
 * click selects the stay so the map can show it. The address states stay apart (D393): `pending`
 * is a lookup under way, never "Unknown location"; `failed` says the lookup failed.
 */
import type { Stay } from '@dominevo/types'
import { useMemo, type JSX } from 'react'
import { useUiText, type UiTextFn } from '../../contexts/ui-text'
import { pageLocale } from '../../lib/format-locale'
import { Badge } from '../../primitives'
import { DataTable, TABLE_SCROLL_MAX_H, type DataColumn } from '../data-table'
import { formatStayWhen, type StayWhenPhrases } from './stay-when'

export interface DeviceStaysTableProps {
  readonly stays: readonly Stay[]
  /** The older stays of the window may be missing (the history was cut to its newest points). */
  readonly truncated: boolean
  /** `startMs` of the selected stay; null = none. */
  readonly selectedStartMs: number | null
  readonly onSelect: (stay: Stay) => void
  /** The clock the day words ("Today") are read against; defaults to the current time. */
  readonly now?: number
}

function phrasesOf(t: UiTextFn): StayWhenPhrases {
  return {
    since: (when) => t('uiLibrary.deviceStays.since', 'Since {{when}}', { when }),
    until: (when) => t('uiLibrary.deviceStays.until', 'Until {{when}}', { when }),
    wholeWindow: t('uiLibrary.deviceStays.wholeWindow', 'The whole period'),
  }
}

function coordinates(stay: Stay): string {
  return `${stay.lat.toFixed(5)}, ${stay.lon.toFixed(5)}`
}

function WhereCell(props: { readonly stay: Stay }): JSX.Element {
  const t = useUiText()
  const { stay } = props
  if (stay.addressState === 'found' && stay.address !== undefined) {
    return <span className="text-foreground">{stay.address.displayName}</span>
  }
  return (
    <span className="flex flex-col">
      {stay.addressState === 'pending' ? (
        <span className="text-foreground-muted">
          {t('uiLibrary.geoAddress.resolving', 'Looking up the address…')}
        </span>
      ) : (
        <span className="text-foreground">
          {t('uiLibrary.deviceStays.unknownLocation', 'Unknown location')}
        </span>
      )}
      {stay.addressState === 'failed' ? (
        <span className="text-xs text-warning">
          {t('uiLibrary.geoAddress.failed', 'The address could not be looked up.')}
        </span>
      ) : null}
      <span className="text-xs text-foreground-muted">{coordinates(stay)}</span>
    </span>
  )
}

export function DeviceStaysTable({
  stays,
  truncated,
  selectedStartMs,
  onSelect,
  now,
}: DeviceStaysTableProps): JSX.Element {
  const t = useUiText()
  const locale = pageLocale()
  const clock = now ?? Date.now()
  const columns = useMemo((): readonly DataColumn<Stay>[] => {
    const phrases = phrasesOf(t)
    return [
      {
        key: 'where',
        mobile: 'primary',
        header: t('uiLibrary.deviceStays.where', 'Where'),
        nowrap: false,
        notSortableReason: t(
          'uiLibrary.deviceStays.whereNotSortable',
          'Addresses are not an order; the list is newest first.',
        ),
        render: (stay) => <WhereCell stay={stay} />,
      },
      {
        key: 'when',
        mobile: 'keep',
        header: t('uiLibrary.deviceStays.when', 'When'),
        sortValue: (stay) => stay.startMs,
        render: (stay) => (
          <span className="flex items-center gap-2">
            <span className="text-foreground">{formatStayWhen(stay, clock, locale, phrases)}</span>
            {stay.endMs === null ? (
              <Badge variant="success" size="sm">
                {t('uiLibrary.deviceStays.now', 'Now')}
              </Badge>
            ) : null}
          </span>
        ),
      },
    ]
  }, [t, clock, locale])

  return (
    <div className="flex flex-col gap-2" data-testid="device-stays">
      <DataTable
        columns={columns}
        rows={stays}
        rowKey={(stay) => stay.startMs}
        onRowClick={onSelect}
        rowClassName={(stay) => (stay.startMs === selectedStartMs ? 'bg-primary/10' : undefined)}
        maxBodyHeight={TABLE_SCROLL_MAX_H}
        minWidthPx={360}
        defaultSort={{ columnKey: 'when', dir: 'desc' }}
        emptyMessage={t('uiLibrary.deviceStays.empty', 'No stays in the last 24 hours.')}
      />
      {truncated ? (
        <p className="text-xs text-foreground-muted" data-testid="device-stays-truncated">
          {t(
            'uiLibrary.deviceStays.truncated',
            'The position history is long: older stays of this period may be missing.',
          )}
        </p>
      ) : null}
    </div>
  )
}
