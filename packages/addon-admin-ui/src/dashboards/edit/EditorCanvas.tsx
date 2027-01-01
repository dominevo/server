/** The page being edited: the grid, with what an editor sees on its sections and widgets. */
import type {
  DashboardBreakpoint,
  DashboardChip,
  DashboardSection,
  DashboardWidget,
} from '@dominevo/types/client'
import { ChipsBox } from './chips/ChipsBox'
import { EmptyState, KebabMenu, useConfirm, useOptionalWidgetRegistry } from '@dominevo/ui-library'
import { LayoutGrid, Pencil, Trash2 } from 'lucide-react'
import { createContext, type ReactNode, type Ref, useCallback, useContext, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../data/page-tiles'
import { GridCanvas, type GridCanvasHandle } from '../grid/GridCanvas'
import { STILL } from '../grid/GridParts'
import type { SizesOf, WidthsOf } from '../grid/gestures'
import { layoutFor } from '../model/derive'
import type { GridRect, GridSize } from '../model/layout'
import { newId } from '../model/new-id'
import { usePageParts, useWidgetSizes } from '../view/page-parts'
import { addonWidths } from '../widgets/addon-widths'
import { coreWidgetOf } from '../widgets/registry'
import { SectionTitle } from '../widgets/SectionHeader'
import { useSizesOfWidget } from '../widgets/style/use-widget-scale'
import { ControlsHidden, PictureOnly } from '../widgets/TileCard'
import { readAddonWidget, useWidgetLabel } from '../widgets/use-addon-widgets'
import { WidgetCell } from '../widgets/WidgetCell'
import { HiddenNow, RuleMark } from './RuleMark'
import type { Additions } from './use-additions'
import type { Editor } from './use-editor'
import { useHiddenNow } from './use-hidden-now'
import { WidgetActions } from './WidgetActions'

/** Read inside the cell, so selecting another widget draws two of them again and not the page. */
const SelectedWidget = createContext<string | null>(null)

/** The controls give way to the actions of the editor, which are gone while a corner is held. */
function EditedCell({
  id,
  sized,
  children,
}: {
  readonly id: string
  readonly sized: boolean
  readonly children: ReactNode
}): ReactNode {
  const selected = useContext(SelectedWidget) === id
  return (
    <PictureOnly.Provider value={true}>
      <ControlsHidden.Provider value={selected && !sized}>{children}</ControlsHidden.Provider>
    </PictureOnly.Provider>
  )
}

interface EditedHeaderProps {
  readonly section: DashboardSection
  readonly onRename: (section: DashboardSection) => void
  readonly onDelete: (section: DashboardSection) => void
}

function EditedHeader({ section, onRename, onDelete }: EditedHeaderProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div className="flex h-full min-w-0 items-center gap-2">
      <SectionTitle section={section} />
      <span {...STILL} className="shrink-0 cursor-default">
        <KebabMenu
          dots="horizontal"
          title={
            section.title === ''
              ? t('dashboards.edit.sectionMenuUntitled')
              : t('dashboards.edit.sectionMenu', { title: section.title })
          }
          triggerClassName="p-1.5"
          items={[
            {
              id: 'rename',
              label: t('dashboards.edit.nameAndIcon'),
              icon: Pencil,
              onClick: () => onRename(section),
            },
            {
              id: 'delete',
              label: t('dashboards.edit.deleteSection.menu'),
              icon: Trash2,
              danger: true,
              separatorBefore: true,
              onClick: () => onDelete(section),
            },
          ]}
        />
      </span>
    </div>
  )
}

export interface EditorCanvasProps {
  readonly ref: Ref<GridCanvasHandle>
  readonly callerId: string
  readonly isAdmin: boolean
  readonly editor: Editor
  readonly breakpoint: DashboardBreakpoint
  readonly additions: Additions
  readonly onRenameSection: (section: DashboardSection) => void
  readonly onOpenSettings: (widgetId: string) => void
  /** The settings of a quick chip; `null`: a new one. */
  readonly onOpenChip: (chipId: string | null) => void
}

const NO_CHIPS: readonly DashboardChip[] = []

export function EditorCanvas(props: EditorCanvasProps): ReactNode {
  const { ref, editor, breakpoint, additions, onRenameSection, onOpenSettings, onOpenChip } = props
  const { draft, page, edit, select, selectedId } = editor
  const { callerId, isAdmin } = props
  const hiddenNow = useHiddenNow(page, { callerId, dashboardId: draft.id, isAdmin, breakpoint })
  const { t } = useTranslation()
  const confirm = useConfirm()
  const tiles = usePageTilesContext()
  const { layout } = useMemo(() => layoutFor(page, breakpoint), [page, breakpoint])
  const { widgets, sections } = usePageParts(page)
  const sizes = useWidgetSizes(layout)
  const labelOf = useWidgetLabel(tiles)
  const registry = useOptionalWidgetRegistry()
  const { drop, openCatalogue, askSection } = additions

  const deleteSection = useCallback(
    async (section: DashboardSection): Promise<void> => {
      const count = section.widgets.length
      const sure =
        count === 0 ||
        (await confirm({
          title: t('dashboards.edit.deleteSection.title'),
          message: t('dashboards.edit.deleteSection.message', { count }),
          confirmLabel: t('dashboards.edit.deleteSection.confirm'),
          cancelLabel: t('dashboards.edit.cancel'),
          variant: 'danger',
        }))
      if (!sure) return
      select(null)
      edit({ type: 'delete-section', sectionId: section.id })
    },
    [confirm, t, select, edit],
  )
  const renderWidget = useCallback(
    (id: string, given?: GridSize): ReactNode => {
      const widget = widgets.get(id)
      const size = given ?? sizes.get(id)
      return (
        widget &&
        size && (
          <EditedCell id={id} sized={given !== undefined}>
            <RuleMark widget={widget}>
              <WidgetCell widget={widget} size={size} />
            </RuleMark>
          </EditedCell>
        )
      )
    },
    [widgets, sizes],
  )
  const renderSectionHeader = useCallback(
    (id: string): ReactNode => {
      const section = sections.get(id)
      return (
        section && (
          <EditedHeader
            section={section}
            onRename={onRenameSection}
            onDelete={(one) => void deleteSection(one)}
          />
        )
      )
    },
    [sections, onRenameSection, deleteSection],
  )
  const nameOf = (id: string): string => {
    const widget = widgets.get(id)
    return widget ? labelOf(widget) : ''
  }
  const canSet = (widget: DashboardWidget): boolean => {
    if (widget.source !== 'addon') return coreWidgetOf(widget) !== null
    return readAddonWidget(registry, widget.widgetId).status === 'ok'
  }
  const renderWidgetActions = (id: string): ReactNode => {
    const widget = widgets.get(id)
    if (!widget) return null
    return (
      <WidgetActions
        name={nameOf(id)}
        onSettings={canSet(widget) ? () => onOpenSettings(id) : undefined}
        onCopy={() => {
          const copyId = newId()
          edit({ type: 'copy-widget', widgetId: id, copyId })
          select(copyId)
        }}
        onDelete={() => {
          select(null)
          edit({ type: 'delete-widget', widgetId: id })
        }}
      />
    )
  }
  const widthsOf = useCallback<WidthsOf>(
    (id) => {
      const widget = widgets.get(id)
      if (widget?.source !== 'addon') return undefined
      const read = readAddonWidget(registry, widget.widgetId)
      return read.status === 'ok' ? addonWidths(read.entry) : undefined
    },
    [widgets, registry],
  )
  const sizesOfWidget = useSizesOfWidget([...widgets.values()], tiles.tileOf)
  const sizesOf: SizesOf = (id) => {
    const widget = widgets.get(id)
    return widget && sizesOfWidget(widget)
  }
  const resize = (kind: 'widget' | 'section') => (id: string, rect: GridRect) =>
    edit({ type: 'resize', breakpoint, target: { kind, id }, rect })
  const gridAdditions = useMemo(
    () => ({ onDrop: drop, onAddWidget: openCatalogue, onAddSection: askSection }),
    [drop, openCatalogue, askSection],
  )
  const emptyPhone = breakpoint === 'phone' && page.sections.length === 0

  return (
    <SelectedWidget.Provider value={selectedId}>
      <ChipsBox
        chips={page.chips ?? NO_CHIPS}
        onChange={(chips) => edit({ type: 'set-chips', pageId: page.id, chips })}
        onOpen={onOpenChip}
      />
      {emptyPhone && (
        <EmptyState
          icon={LayoutGrid}
          title={t('dashboards.emptyPage.title')}
          description={t('dashboards.edit.emptyPage')}
        />
      )}
      <HiddenNow.Provider value={hiddenNow}>
        <GridCanvas
          ref={ref}
          sections={layout.sections}
          breakpoint={breakpoint}
          editing
          selectedId={selectedId}
          onSelect={select}
          onMoveWidget={(id, sectionId, to) =>
            edit({ type: 'move', breakpoint, target: { kind: 'widget', id, sectionId }, to })
          }
          onResizeWidget={resize('widget')}
          onMoveSection={(id, to) =>
            edit({ type: 'move', breakpoint, target: { kind: 'section', id }, to })
          }
          onResizeSection={resize('section')}
          widgetName={nameOf}
          sectionTitle={(id) => sections.get(id)?.title ?? ''}
          renderWidget={renderWidget}
          renderSectionHeader={renderSectionHeader}
          renderWidgetActions={renderWidgetActions}
          additions={gridAdditions}
          widthsOf={widthsOf}
          sizesOf={sizesOf}
        />
      </HiddenNow.Provider>
    </SelectedWidget.Provider>
  )
}
