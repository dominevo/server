import type { DeviceHistoryQueryManyEntry, Stay } from '@dominevo/types'
import {
  DataTable,
  DeviceStaysTable,
  HistoryCutNote,
  StatusBadge,
  type DataColumn,
} from '@dominevo/ui-library'
import { FIXTURE_ROWS, FX, type FixtureRow } from './fixtures'
import { listEntry, type GalleryEntry } from './gallery-model'

const COLUMNS: readonly DataColumn<FixtureRow>[] = [
  {
    key: 'name',
    header: FX.label,
    mobile: 'primary',
    render: (row) => row.name,
    sortValue: (row) => row.name,
  },
  {
    key: 'kind',
    header: FX.section,
    mobile: 'detail',
    render: (row) => row.kind,
    sortValue: (row) => row.kind,
  },
  {
    key: 'status',
    header: FX.rowLabel,
    mobile: 'keep',
    render: (row) => <StatusBadge status={row.status} size="sm" />,
    notSortableReason: FX.hint,
  },
  {
    key: 'streams',
    header: FX.tabOne,
    mobile: 'hidden',
    align: 'right',
    render: (row) => row.streams,
    sortValue: (row) => row.streams,
  },
]

/** A fixed clock, so the day words of the stays never change between two captures. */
const STAYS_NOW = Date.UTC(2026, 0, 15, 12, 0)
const HOUR_MS = 3_600_000

const STAYS: readonly Stay[] = [
  {
    startMs: STAYS_NOW - 3 * HOUR_MS,
    endMs: null,
    lat: 0.5,
    lon: 0.5,
    fixCount: 4,
    placeIds: [],
    address: { displayName: FX.label },
    addressState: 'found',
    startsBeforeWindow: false,
    endsAfterWindow: false,
  },
  {
    startMs: STAYS_NOW - 30 * HOUR_MS,
    endMs: STAYS_NOW - 20 * HOUR_MS,
    lat: 0.25,
    lon: 0.25,
    fixCount: 9,
    placeIds: [],
    addressState: 'failed',
    startsBeforeWindow: false,
    endsAfterWindow: false,
  },
]

const noop = (): void => undefined

/** One answer of a history read that was cut: the only case in which the note is drawn. */
const CUT_ANSWERS: readonly DeviceHistoryQueryManyEntry[] = [
  { ok: true, result: { resolution: 'raw', series: [], truncated: true } },
]

export const DATA_ENTRIES: readonly GalleryEntry[] = [
  listEntry(
    'DataTable',
    [
      [
        'State=rows',
        () => <DataTable columns={COLUMNS} rows={FIXTURE_ROWS} rowKey={(row) => row.id} />,
      ],
      [
        'State=sorted',
        () => (
          <DataTable
            columns={COLUMNS}
            rows={FIXTURE_ROWS}
            rowKey={(row) => row.id}
            defaultSort={{ columnKey: 'name', dir: 'asc' }}
          />
        ),
      ],
      [
        'State=empty',
        () => (
          <DataTable
            columns={COLUMNS}
            rows={[]}
            rowKey={(row) => row.id}
            emptyMessage={FX.emptyTitle}
          />
        ),
      ],
    ],
    {
      limit:
        'InstancesTable (admin-ui local) is a DataTable over live integration data; this is the same table over fixture rows.',
    },
  ),
  listEntry('DeviceStaysTable', [
    [
      'State=rows',
      () => (
        <DeviceStaysTable
          stays={STAYS}
          truncated={false}
          selectedStartMs={null}
          onSelect={noop}
          now={STAYS_NOW}
        />
      ),
    ],
    [
      'State=selected',
      () => (
        <DeviceStaysTable
          stays={STAYS}
          truncated
          selectedStartMs={STAYS_NOW - 3 * HOUR_MS}
          onSelect={noop}
          now={STAYS_NOW}
        />
      ),
    ],
    [
      'State=empty',
      () => (
        <DeviceStaysTable
          stays={[]}
          truncated={false}
          selectedStartMs={null}
          onSelect={noop}
          now={STAYS_NOW}
        />
      ),
    ],
  ]),
  listEntry('HistoryCutNote', [['State=cut', () => <HistoryCutNote entries={CUT_ANSWERS} />]]),
]
