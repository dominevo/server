/**
 * Places (the Places tab of System → Settings): the named circles an operator draws on the map ("Office", "Gym").
 * Presence is the name of the place a device is in, or `not_home` outside every place. Add and
 * edit open `PlaceDialog` (one Save); delete is the table's confirmed destructive action.
 */
import type { Place } from '@dominevo/types'
import type { DataColumn } from '@dominevo/ui-library'
import {
  Button,
  DataTable,
  EmptyState,
  ErrorBox,
  IconButton,
  Skeleton,
  TABLE_SCROLL_MAX_H,
  pushToast,
  usePlacesList,
  usePlacesRemove,
} from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { MapPin, Pencil, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { AdminPage } from '../../components/AdminPage'
import { EmbeddedPageHead } from '../../components/EmbeddedPageHead'
import { PlaceDialog } from './PlaceDialog'
import { EMPTY_PLACE_DRAFT, draftOfPlace, formatCoordinates, type PlaceDraft } from './places-model'

export function PlacesPage({
  embedded = false,
}: {
  readonly embedded?: boolean
} = {}): ReactElement {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const places = usePlacesList({})
  const [editing, setEditing] = useState<PlaceDraft | null>(null)
  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: [['places']] })
  }
  const remove = usePlacesRemove({ onSuccess: refresh })

  const columns = useMemo(
    (): readonly DataColumn<Place>[] => [
      {
        mobile: 'primary',
        key: 'name',
        header: t('system.places.name', 'Name'),
        sortValue: (p) => p.name.toLowerCase(),
        render: (p) => <span className="font-medium text-foreground">{p.name}</span>,
      },
      {
        mobile: 'detail',
        key: 'position',
        header: t('system.places.position', 'Position'),
        notSortableReason: t('system.places.positionNotSortable', 'Coordinates have no order'),
        render: (p) => (
          <span className="font-mono text-xs text-foreground-muted">
            {formatCoordinates(p.latitude, p.longitude)}
          </span>
        ),
      },
      {
        mobile: 'keep',
        key: 'radius',
        header: t('system.places.radius', 'Radius'),
        sortValue: (p) => p.radiusM,
        render: (p) => (
          <span className="text-xs text-foreground-muted">
            {t('system.places.radiusValue', '{{radius}} m', { radius: p.radiusM })}
          </span>
        ),
      },
      {
        mobile: 'keep',
        key: 'actions',
        align: 'right',
        notSortableReason: t('system.places.actionsNotSortable', 'Row actions'),
        render: (p, _i, table) => (
          <span className="flex justify-end gap-1">
            <IconButton
              aria-label={t('common.edit', 'Edit')}
              icon={Pencil}
              variant="ghost"
              size="sm"
              onClick={() => setEditing(draftOfPlace(p))}
            />
            <IconButton
              aria-label={t('common.delete', 'Delete')}
              icon={Trash2}
              variant="ghost"
              size="sm"
              onClick={() =>
                void table.destructive(p, {
                  title: t('system.places.deleteTitle', 'Delete {{name}}?', { name: p.name }),
                  message: t(
                    'system.places.deleteMessage',
                    'Devices inside it read as not home, unless another place holds them.',
                  ),
                  confirmLabel: t('common.delete', 'Delete'),
                  run: async () => {
                    await remove.mutateAsync({ id: p.id })
                  },
                })
              }
            />
          </span>
        ),
      },
    ],
    [t, remove],
  )

  const body = (): ReactElement => {
    if (places.isPending) return <Skeleton className="h-40 w-full" />
    if (places.isError) {
      return (
        <ErrorBox
          message={
            places.error.message || t('system.places.loadFailed', 'Could not load the places.')
          }
        />
      )
    }
    if (places.data.length === 0) {
      return (
        <EmptyState
          icon={MapPin}
          title={t('system.places.emptyTitle', 'No places yet')}
          description={t(
            'system.places.emptyDescription',
            'Draw a place on the map, such as the office or the gym, to know when a phone or a car arrives or leaves.',
          )}
        />
      )
    }
    return (
      <DataTable
        columns={columns}
        rows={places.data}
        rowKey={(p) => p.id}
        onRowActionError={(message, p) =>
          pushToast({
            title: t('system.places.deleteFailed', 'Could not delete {{name}}', { name: p.name }),
            message,
            severity: 'critical',
          })
        }
        maxBodyHeight={TABLE_SCROLL_MAX_H}
        defaultSort={{ columnKey: 'name', dir: 'asc' }}
      />
    )
  }

  const subtitle = t(
    'system.places.subtitle',
    'Named circles on the map. A device is in a place while its position is inside the circle.',
  )
  const addButton = (
    <Button size="sm" onClick={() => setEditing(EMPTY_PLACE_DRAFT)}>
      <Plus className="h-3.5 w-3.5" />
      {t('system.places.add', 'Add place')}
    </Button>
  )

  return (
    <AdminPage
      embedded={embedded}
      icon={MapPin}
      title={t('system.places.title', 'Places')}
      subtitle={subtitle}
      actions={addButton}
    >
      {embedded && <EmbeddedPageHead subtitle={subtitle} actions={addButton} />}
      {body()}
      {editing !== null && (
        <PlaceDialog
          draft={editing}
          others={places.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            refresh()
          }}
        />
      )}
    </AdminPage>
  )
}
