import { DataTable, StatusBadge, type DataColumn } from '@dominevo/ui-library'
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
]
