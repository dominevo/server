/**
 * Areas (the Areas tab of System → Settings): ONE tree of the places of the site, to any depth,
 * and the devices in each (planning#961). Storage disks live on Data → Storage.
 *
 * Left: the area tree (`AreaTree`) with an "Unassigned devices" entry above it.
 * Right: the devices of the selected area, or the unassigned ones
 * (`AreaDevicesPanel`). The selection lives in the URL (`?area=<id>`,
 * `?area=unassigned`), replaced, not pushed. A parent area includes the devices of
 * every area inside it; that inclusion is computed server-side by `areaIncludes`.
 */
import type { Area } from '@dominevo/types'
import {
  AddManyDialog,
  type AddManyItem,
  Button,
  useDeviceManagerDeleteArea,
  useDeviceManagerEnsureArea,
  useDeviceManagerListAll,
  useDeviceManagerListAreas,
  useDeviceManagerSetDeviceArea,
  useDeviceManagerUpdateArea,
} from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { MapPin, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { AdminPage } from '../components/AdminPage'
import { EmbeddedPageHead } from '../components/EmbeddedPageHead'
import { AreaDevicesPanel, type AreaDevice } from './areas/AreaDevicesPanel'
import { type AreaDraft, AreaEditDialog } from './areas/AreaEditDialog'
import { AreaTree } from './areas/AreaTree'

/** URL value of the Unassigned entry (`?area=`). */
export const AREAS_UNASSIGNED = 'unassigned'

type Editing =
  | { readonly kind: 'create'; readonly parentId: string | null }
  | { readonly kind: 'edit'; readonly area: Area }

export function AreasPage({ embedded = false }: { readonly embedded?: boolean } = {}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const { data: areaList, isLoading: areasLoading } = useDeviceManagerListAreas()
  const { data: raw, isLoading: devicesLoading } = useDeviceManagerListAll({ projection: 'slim' })
  const areas = useMemo<readonly Area[]>(() => areaList ?? [], [areaList])

  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const [editing, setEditing] = useState<Editing | null>(null)
  const [adding, setAdding] = useState(false)

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: [['deviceManager', 'listAreas']] })
    void queryClient.invalidateQueries({ queryKey: [['deviceManager', 'listAll']] })
  }
  const ensureArea = useDeviceManagerEnsureArea({ onSuccess: refresh })
  const updateArea = useDeviceManagerUpdateArea({ onSuccess: refresh })
  const deleteArea = useDeviceManagerDeleteArea({ onSuccess: refresh })
  const setDeviceArea = useDeviceManagerSetDeviceArea({ onSuccess: refresh })

  const fleet = useMemo<readonly AreaDevice[]>(
    () =>
      (raw ?? []).map((d) => ({
        id: d.id,
        name: d.name,
        type: String(d.type),
        stableId: d.stableId,
        role: d.role ?? null,
        online: d.online,
        parentDeviceId: d.parentDeviceId,
        areaId: d.areaId ?? null,
      })),
    [raw],
  )
  const topLevel = useMemo(() => fleet.filter((d) => d.parentDeviceId === null), [fleet])

  const requested = params.get('area')
  const showUnassigned = requested === AREAS_UNASSIGNED
  // A selection that no longer exists (deleted, stale link) falls back to the first area.
  const selected = showUnassigned
    ? null
    : (areas.find((a) => a.id === requested) ?? areas[0] ?? null)
  const unassignedCount = topLevel.filter((d) => d.areaId === null).length

  const select = (value: string): void =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('area', value)
        return next
      },
      { replace: true },
    )

  const toggleCollapsed = (id: string): void =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const save = async (draft: AreaDraft): Promise<void> => {
    if (editing === null) return
    const description = draft.description.trim()
    if (editing.kind === 'create') {
      const created = await ensureArea.mutateAsync({
        name: draft.name,
        parentId: draft.parentId,
        ...(draft.icon !== null ? { icon: draft.icon } : {}),
        ...(description.length > 0 ? { description } : {}),
      })
      select(created.id)
      return
    }
    const { area } = editing
    await updateArea.mutateAsync({
      id: area.id,
      patch: {
        ...(draft.name !== area.name ? { name: draft.name } : {}),
        ...(draft.parentId !== area.parentId ? { parentId: draft.parentId } : {}),
        ...(draft.icon !== (area.icon ?? null) ? { icon: draft.icon } : {}),
        ...(description !== (area.description ?? '')
          ? { description: description.length === 0 ? null : description }
          : {}),
      },
    })
  }

  const onAssign = (deviceIds: readonly number[], areaId: string | null): void => {
    for (const deviceId of deviceIds) setDeviceArea.mutate({ deviceId, areaId })
  }

  const addItems = useMemo((): readonly AddManyItem<number>[] => {
    const areaName = new Map(areas.map((a) => [a.id, a.name]))
    return topLevel.map((d) => {
      const group = d.areaId === null ? undefined : areaName.get(d.areaId)
      return {
        id: d.id,
        name: d.name,
        detail: d.type,
        type: d.type,
        ...(group !== undefined ? { group } : {}),
      }
    })
  }, [topLevel, areas])
  const busy = setDeviceArea.isPending || ensureArea.isPending || updateArea.isPending
  const loading = areasLoading || devicesLoading

  const subtitle = t(
    'areas.subtitle',
    'The places of the site, as one tree. Assign any device here — storage disks are under Data → Storage.',
  )
  const addButton = (
    <Button
      size="sm"
      onClick={() => setEditing({ kind: 'create', parentId: selected?.id ?? null })}
    >
      <Plus className="h-3.5 w-3.5" aria-hidden />
      {t('areas.add', 'Add area')}
    </Button>
  )

  return (
    <AdminPage
      embedded={embedded}
      icon={MapPin}
      title={t('areas.title', 'Areas')}
      subtitle={subtitle}
      actions={addButton}
    >
      {embedded && <EmbeddedPageHead subtitle={subtitle} actions={addButton} />}
      <div
        className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
        data-testid="areas-page"
      >
        <div className="flex min-w-0 flex-col gap-2">
          <Button
            variant={showUnassigned ? 'primary' : 'outline'}
            size="sm"
            className="self-start"
            aria-pressed={showUnassigned}
            onClick={() => select(AREAS_UNASSIGNED)}
          >
            {t('areas.unassignedEntry', {
              count: unassignedCount,
              defaultValue: 'Unassigned devices · {{count}}',
            })}
          </Button>
          <AreaTree
            areas={areas}
            devices={topLevel}
            allDevices={fleet}
            selectedId={selected?.id ?? null}
            collapsed={collapsed}
            onToggleCollapsed={toggleCollapsed}
            onSelect={select}
            onAddChild={(parent) => setEditing({ kind: 'create', parentId: parent.id })}
            onEdit={(area) => setEditing({ kind: 'edit', area })}
            onDelete={(area) => deleteArea.mutateAsync({ id: area.id })}
          />
        </div>
        <div className="min-w-0">
          {selected === null && !showUnassigned ? (
            <p className="text-xs text-foreground-subtle">
              {loading
                ? t('common.loading', 'Loading…')
                : t('areas.pickOne', 'Pick an area to see its devices.')}
            </p>
          ) : (
            <AreaDevicesPanel
              key={selected?.id ?? AREAS_UNASSIGNED}
              areas={areas}
              area={selected}
              devices={topLevel}
              busy={busy}
              loading={loading}
              onAssign={onAssign}
              onAddDevices={() => setAdding(true)}
            />
          )}
        </div>
      </div>

      {editing !== null && (
        <AreaEditDialog
          areas={areas}
          area={editing.kind === 'edit' ? editing.area : null}
          initialParentId={editing.kind === 'create' ? editing.parentId : null}
          onSave={save}
          onClose={() => setEditing(null)}
        />
      )}
      <AddManyDialog
        open={adding && selected !== null}
        title={t('areas.addDialogTitle', {
          name: selected?.name ?? '',
          defaultValue: 'Add devices to {{name}}',
        })}
        items={addItems}
        listState={devicesLoading ? 'pending' : 'answered'}
        lockedIds={topLevel.filter((d) => d.areaId === selected?.id).map((d) => d.id)}
        lockedNote={t('areas.addDialog.alreadyHere')}
        confirmLabel={(count) => t('areas.addDialog.confirm', { count })}
        suggestions={{
          heading: t('areas.addDialog.suggested'),
          ids: topLevel.filter((d) => d.areaId === null).map((d) => d.id),
        }}
        busy={setDeviceArea.isPending}
        onConfirm={(ids) => {
          if (selected !== null) onAssign(ids, selected.id)
          setAdding(false)
        }}
        onClose={() => setAdding(false)}
      />
    </AdminPage>
  )
}
