import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Badge,
  Button,
  ErrorBox,
  ItemFormDialog,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useOsdManagerGetDeviceOsd,
  useOsdManagerRemoveVirtualLayer,
  useOsdManagerRenderDevice,
  useOsdManagerSetSlotBinding,
  useOsdManagerSetVirtualLayer,
} from '@dominevo/ui-library'
import { Loader2, Monitor } from 'lucide-react'
import type { OsdNamedTemplate, OsdSlotBinding, OsdVirtualLayer } from '@dominevo/types'
import { useT } from '../i18n/index.js'
import { OsdCameraSection } from './OsdCameraSection.js'
import { OsdGeneralTab } from './OsdGeneralTab.js'
import { VirtualLayerEditor } from './VirtualLayerEditor.js'
import {
  activeSourceChips,
  cameraOsdStatus,
  cameraStatusLabel,
  cameraStatusTone,
  dirtySlotBindings,
  dirtyVirtualLayers,
  draftForSlot,
  type OsdCameraRow,
  sourceSummary,
  virtualLayerTabs,
} from '../ui/osd-page-model.js'

interface CameraOsdStatusCellProps {
  readonly cameraId: number
  readonly supportsOsd: boolean
  readonly onRefetchReady: (deviceId: number, refetch: () => void) => void
}

/** Collapsed Status column — same query key as the expanded detail. */
export function CameraOsdStatusCell({
  cameraId,
  supportsOsd,
  onRefetchReady,
}: CameraOsdStatusCellProps) {
  const osdQuery = useOsdManagerGetDeviceOsd({ deviceId: cameraId }, { enabled: supportsOsd })

  useEffect(() => {
    if (!supportsOsd) return
    onRefetchReady(cameraId, () => void osdQuery.refetch())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraId, supportsOsd, osdQuery.refetch])

  if (supportsOsd && osdQuery.isLoading) {
    return <Loader2 className="h-3 w-3 animate-spin text-foreground-subtle" />
  }

  const status = cameraOsdStatus(supportsOsd, osdQuery.data?.slots ?? [])
  return <Badge variant={cameraStatusTone(status)}>{cameraStatusLabel(status)}</Badge>
}

interface CameraOsdSourcesCellProps {
  readonly cameraId: number
  readonly supportsOsd: boolean
  readonly templateNameById: ReadonlyMap<string, string>
}

/** Collapsed Active-sources column. */
export function CameraOsdSourcesCell({
  cameraId,
  supportsOsd,
  templateNameById,
}: CameraOsdSourcesCellProps) {
  const { t } = useT()
  const osdQuery = useOsdManagerGetDeviceOsd({ deviceId: cameraId }, { enabled: supportsOsd })

  if (!supportsOsd) {
    return <span className="text-xs text-foreground-subtle">{t('row.noWritableOverlays')}</span>
  }

  if (osdQuery.isLoading) {
    return <span className="text-xs text-foreground-subtle">{t('row.loading')}</span>
  }

  const chips = activeSourceChips(osdQuery.data?.slots ?? [], templateNameById)
  if (chips.length === 0) {
    return <span className="text-xs text-foreground-subtle">{t('row.noActiveSources')}</span>
  }

  const label = chips.map((chip) => chip.label).join(' · ')
  return (
    <span
      className="block max-w-[16rem] break-words text-xs text-foreground line-clamp-2"
      title={label}
    >
      {label}
    </span>
  )
}

interface CameraRenderNowButtonProps {
  readonly cameraId: number
  readonly supportsOsd: boolean
  readonly onRendered: () => void
}

/** Table row action — re-render overlays for this camera. */
export function CameraRenderNowButton({
  cameraId,
  supportsOsd,
  onRendered,
}: CameraRenderNowButtonProps) {
  const { t } = useT()
  const renderDevice = useOsdManagerRenderDevice()
  if (!supportsOsd) return null
  return (
    <Button
      type="button"
      variant="primary"
      size="sm"
      disabled={renderDevice.isPending}
      aria-label={t('row.renderNow')}
      onClick={(event) => {
        event.stopPropagation()
        renderDevice.mutate({ deviceId: cameraId }, { onSuccess: onRendered })
      }}
    >
      {renderDevice.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
      {t('row.renderNow')}
    </Button>
  )
}

interface CameraOsdDetailProps {
  readonly camera: OsdCameraRow
  readonly templates: readonly OsdNamedTemplate[]
  readonly onRefetchReady: (deviceId: number, refetch: () => void) => void
  readonly onClose: () => void
}

const GENERAL_TAB = 'general'
const slotTab = (slotId: string): string => `slot:${slotId}`
const virtualTab = (layerId: string): string => `virtual:${layerId}`

/** Camera OSD dialog — General, then one tab per onboard slot and per virtual layer. */
export function CameraOsdDetail({
  camera,
  templates,
  onRefetchReady,
  onClose,
}: CameraOsdDetailProps) {
  const { t } = useT()
  // Virtual layers need no firmware slot: the query runs for every camera.
  const osdQuery = useOsdManagerGetDeviceOsd({ deviceId: camera.id }, { enabled: true })
  const slots = osdQuery.data?.slots ?? []

  const [drafts, setDrafts] = useState<Readonly<Record<string, OsdSlotBinding>>>({})
  const [baselines, setBaselines] = useState<Readonly<Record<string, OsdSlotBinding>>>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<string>(GENERAL_TAB)
  const [virtualDrafts, setVirtualDrafts] = useState<readonly OsdVirtualLayer[] | undefined>(
    undefined,
  )
  const [virtualBaseline, setVirtualBaseline] = useState<readonly OsdVirtualLayer[]>([])
  const virtualSeedKey =
    osdQuery.data === undefined
      ? null
      : `${camera.id}:${JSON.stringify(osdQuery.data.virtualLayers)}`
  const serverVirtualRef = useRef(osdQuery.data?.virtualLayers)
  serverVirtualRef.current = osdQuery.data?.virtualLayers

  useEffect(() => {
    const server = serverVirtualRef.current
    if (virtualSeedKey === null || server === undefined) {
      setVirtualDrafts(undefined)
      return
    }
    setVirtualDrafts(server)
    setVirtualBaseline(server)
  }, [virtualSeedKey])

  const setVirtualLayer = useOsdManagerSetVirtualLayer()
  const removeVirtualLayer = useOsdManagerRemoveVirtualLayer()

  const setBinding = useOsdManagerSetSlotBinding()
  const saving = setBinding.isPending || setVirtualLayer.isPending || removeVirtualLayer.isPending

  const bindingSeed = useMemo(() => {
    if (osdQuery.data === undefined) return null
    const next: Record<string, OsdSlotBinding> = {}
    for (const slot of osdQuery.data.slots) {
      if (slot.readOnly) continue
      next[slot.slotId] = draftForSlot(slot)
    }
    return {
      key: `${camera.id}:${osdQuery.data.slots.map((slot) => `${slot.slotId}:${JSON.stringify(slot.binding)}`).join('|')}`,
      drafts: next,
    }
  }, [camera.id, osdQuery.data])

  const bindingSeedRef = useRef(bindingSeed)
  bindingSeedRef.current = bindingSeed

  useEffect(() => {
    const seed = bindingSeedRef.current
    if (!camera.supportsOsd || seed === null) {
      setDrafts({})
      setBaselines({})
      return
    }
    setDrafts(seed.drafts)
    setBaselines(seed.drafts)
    setSaveError(null)
  }, [camera.supportsOsd, bindingSeed?.key])

  useEffect(() => {
    if (!camera.supportsOsd) return
    onRefetchReady(camera.id, () => void osdQuery.refetch())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera.id, camera.supportsOsd, osdQuery.refetch])

  const writableIds = useMemo(
    () => slots.filter((slot) => !slot.readOnly).map((slot) => slot.slotId),
    [slots],
  )
  const pendingWrites = useMemo(
    () => dirtySlotBindings(writableIds, drafts, baselines),
    [baselines, drafts, writableIds],
  )

  const virtualChanges = useMemo(
    () => dirtyVirtualLayers(virtualDrafts ?? virtualBaseline, virtualBaseline),
    [virtualBaseline, virtualDrafts],
  )
  const virtualDirty = virtualChanges.upserts.length + virtualChanges.removedIds.length > 0

  const save = useCallback(async (): Promise<void> => {
    setSaveError(null)
    try {
      for (const { slotId, binding } of pendingWrites) {
        await setBinding.mutateAsync({
          deviceId: camera.id,
          slotId,
          binding,
        })
      }
      for (const layer of virtualChanges.upserts) {
        await setVirtualLayer.mutateAsync({ deviceId: camera.id, layer })
      }
      for (const id of virtualChanges.removedIds) {
        await removeVirtualLayer.mutateAsync({ deviceId: camera.id, id })
      }
      setBaselines(drafts)
      void osdQuery.refetch()
      onClose()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }, [
    camera.id,
    drafts,
    onClose,
    osdQuery,
    pendingWrites,
    removeVirtualLayer,
    setBinding,
    setVirtualLayer,
    virtualChanges,
  ])

  const canSave = !saving && (pendingWrites.length > 0 || virtualDirty)
  const loadError = osdQuery.error
  const templateNameById = useMemo(
    () => new Map(templates.map((tpl) => [tpl.id, tpl.name])),
    [templates],
  )

  const slotsNotice = ((): ReactNode => {
    if (camera.supportsOsd && osdQuery.isLoading) {
      return (
        <div className="flex items-center gap-2 text-xs text-foreground-subtle">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t('row.loadingSlots')}
        </div>
      )
    }
    if (!camera.supportsOsd) {
      return <p className="text-xs text-foreground-subtle">{t('row.noSlotsSupport')}</p>
    }
    if (osdQuery.data?.supported && slots.length === 0) {
      return <p className="text-xs text-foreground-subtle">{t('row.noSlotsReported')}</p>
    }
    return null
  })()

  const renderSlot = (slot: (typeof slots)[number]): ReactNode => {
    const draft = drafts[slot.slotId]
    if (slot.readOnly || draft === undefined) {
      return (
        <div data-testid="osd-slot-readonly">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{slot.kind}</Badge>
            <Badge variant="warning">{t('row.readOnly')}</Badge>
          </div>
          <p className="text-xs text-foreground-subtle">
            {t('row.ownedByCamera')}
            {slot.cameraText ? ` ${t('row.currently', { text: slot.cameraText })}` : ''}
          </p>
          <p className="text-xs text-foreground-subtle">
            {sourceSummary(slot.binding, templateNameById)}
          </p>
        </div>
      )
    }
    return (
      <OsdCameraSection
        deviceId={camera.id}
        slot={slot}
        binding={draft}
        onBindingChange={(next) => setDrafts((current) => ({ ...current, [slot.slotId]: next }))}
        templates={templates}
        refreshingCurrent={osdQuery.isFetching}
        onRefreshCurrent={() => osdQuery.refetch()}
      />
    )
  }

  const virtualTabs = virtualLayerTabs(virtualDrafts ?? [])
  const virtualLabel = (tab: (typeof virtualTabs)[number]): string => {
    const name = t(`virtual.anchor.${tab.position}`)
    return tab.nth > 1 ? `${name} (${String(tab.nth)})` : name
  }
  const replaceVirtualLayer = (next: OsdVirtualLayer): void => {
    if (virtualDrafts === undefined) return
    setVirtualDrafts(virtualDrafts.map((layer) => (layer.id === next.id ? next : layer)))
  }

  const tabIds = [
    GENERAL_TAB,
    ...slots.map((slot) => slotTab(slot.slotId)),
    ...virtualTabs.map((tab) => virtualTab(tab.id)),
  ]
  const activeId = tabIds.includes(activeTab) ? activeTab : GENERAL_TAB

  const body = loadError ? (
    <ErrorBox message={loadError.message} title={t('row.loadFailed', { name: camera.name })} />
  ) : (
    <div className="space-y-4" data-testid="osd-camera-layers">
      {slotsNotice}
      <Tabs value={activeId} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value={GENERAL_TAB}>{t('general.tab')}</TabsTrigger>
          {slots.map((slot) => (
            <TabsTrigger key={slot.slotId} value={slotTab(slot.slotId)}>
              {slot.slotId}
            </TabsTrigger>
          ))}
          {virtualTabs.map((tab) => (
            <TabsTrigger key={tab.id} value={virtualTab(tab.id)}>
              {virtualLabel(tab)}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={GENERAL_TAB}>
          <OsdGeneralTab layers={virtualDrafts} onChange={setVirtualDrafts} />
        </TabsContent>
        {slots.map((slot) => (
          <TabsContent
            key={slot.slotId}
            value={slotTab(slot.slotId)}
            data-testid={`osd-layer-${slot.slotId}`}
          >
            {renderSlot(slot)}
          </TabsContent>
        ))}
        {(virtualDrafts ?? []).map((layer) => (
          <TabsContent key={layer.id} value={virtualTab(layer.id)}>
            <VirtualLayerEditor
              deviceId={camera.id}
              layer={layer}
              templates={templates}
              onChange={replaceVirtualLayer}
            />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  )

  const showSave =
    !osdQuery.isLoading &&
    loadError === null &&
    ((camera.supportsOsd && writableIds.length > 0) ||
      virtualDirty ||
      (virtualDrafts?.length ?? 0) > 0)

  return (
    <ItemFormDialog
      open
      onClose={onClose}
      title={camera.name}
      icon={Monitor}
      width="xl"
      testId="osd-camera-editor"
      error={saveError}
      footer={
        showSave ? (
          <Button
            type="button"
            size="sm"
            disabled={!canSave}
            data-testid="osd-camera-save"
            onClick={() => void save()}
          >
            {saving ? t('row.saving') : t('row.save')}
          </Button>
        ) : null
      }
    >
      {body}
    </ItemFormDialog>
  )
}
