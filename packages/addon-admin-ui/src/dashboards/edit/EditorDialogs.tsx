/** The one dialog the editor has open: a question of the catalogue, a name, or settings. */
import {
  DASHBOARD_COLUMNS,
  type DashboardBreakpoint,
  type DashboardChip,
  type DashboardWidget,
} from '@dominevo/types/client'
import { useOptionalWidgetRegistry } from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../data/page-tiles'
import { layoutFor } from '../model/derive'
import type { RenameTarget } from '../model/draft'
import { newId } from '../model/new-id'
import { useScaleOfTile } from '../widgets/style/use-widget-scale'
import { readAddonWidget, useWidgetLabel } from '../widgets/use-addon-widgets'
import { AddDeviceDialog } from './AddDeviceDialog'
import { AddonWidgetSettings } from './AddonWidgetSettings'
import { CatalogueSheet } from './CataloguePanels'
import { ChipDialog } from './chips/ChipDialog'
import { NameDialog, type NamedLabel } from './NameDialog'
import { coreOfferOf, sizeOf } from './offers'
import { DevicePickDialog, RoomPickDialog } from './PickDialogs'
import type { Additions } from './use-additions'
import type { Editor } from './use-editor'
import { WidgetSettings } from './WidgetSettings'
import { withSetting } from './widget-options'

/** What is asked beside what the catalogue asks. */
export type EditorQuestion =
  | { readonly kind: 'rename'; readonly target: RenameTarget; readonly start: NamedLabel }
  | { readonly kind: 'new-page' }
  /** `deviceId`: the one picked in its settings, not on the page yet. */
  | { readonly kind: 'settings'; readonly widgetId: string; readonly deviceId?: number }
  /** A quick chip of the page; `start` is `null` for a new one, whose id is `chipId`. */
  | {
      readonly kind: 'chip'
      readonly chipId: string
      readonly start: DashboardChip | null
      readonly deviceId?: number
    }

export interface EditorDialogsProps {
  readonly callerId: string
  readonly isAdmin: boolean
  readonly editor: Editor
  readonly additions: Additions
  readonly breakpoint: DashboardBreakpoint
  readonly question: EditorQuestion | null
  readonly onAsk: (question: EditorQuestion) => void
  /** How wide a cell of the page is now. */
  readonly cellPx: () => number | null
  readonly onClose: () => void
}

/** The columns of the section something is added to, or of the page where that has none. */
function useTargetColumns({ additions, editor, breakpoint }: EditorDialogsProps): number {
  const { layout } = layoutFor(editor.page, breakpoint)
  return (
    layout.sections.find(({ id }) => id === additions.target?.id)?.w ??
    DASHBOARD_COLUMNS[breakpoint]
  )
}

function StyleStepDialog(props: EditorDialogsProps & { readonly widget: DashboardWidget }) {
  const { widget, additions, cellPx } = props
  // As it is when the dialog opens: the page under it stays as it is.
  const [cell] = useState(cellPx)
  return (
    <AddDeviceDialog
      callerId={props.callerId}
      isAdmin={props.isAdmin}
      widget={widget}
      columns={useTargetColumns(props)}
      cellPx={cell}
      onDevice={additions.pickDevice}
      onDone={additions.addFilled}
      onClose={additions.cancel}
    />
  )
}

/** A widget that says nothing until it is set: its settings come before it is on the page. */
function NewWidgetDialog(props: EditorDialogsProps & { readonly widget: DashboardWidget }) {
  const { widget, additions, editor, breakpoint, callerId, isAdmin } = props
  const { t } = useTranslation()
  const { draft, page } = editor
  const columns = useTargetColumns(props)
  const offer = coreOfferOf(widget.widgetId)
  const name = t(`dashboards.widget.${widget.widgetId}`)
  return (
    <WidgetSettings
      widget={widget}
      name={name}
      ownName={name}
      pages={draft.content.pages.filter(({ id }) => id !== page.id)}
      editing={{ callerId, dashboardId: draft.id, isAdmin, breakpoint }}
      isNew
      size={offer ? sizeOf(offer) : { w: columns, h: 1 }}
      columns={columns}
      onDone={({ size, options, config, devices }) =>
        additions.addFilled({ ...widget, ...options, config, devices: [...devices] }, size)
      }
      onClose={additions.cancel}
    />
  )
}

function AdditionDialog(props: EditorDialogsProps): ReactNode {
  const { additions, callerId } = props
  const { t } = useTranslation()
  const { step, cancel } = additions
  switch (step?.kind) {
    case undefined:
      return null
    case 'catalogue':
      return <CatalogueSheet isAdmin={props.isAdmin} additions={additions} />
    case 'device':
      return (
        <DevicePickDialog
          callerId={callerId}
          offer={step.offer}
          onPick={additions.pickDevice}
          onClose={cancel}
        />
      )
    case 'style':
      return <StyleStepDialog {...props} widget={step.widget} />
    case 'content':
      return <NewWidgetDialog key={step.widget.id} {...props} widget={step.widget} />
    case 'room':
      return (
        <RoomPickDialog
          title={t('dashboards.edit.room.title')}
          callerId={callerId}
          onPick={additions.pickRoom}
          onClose={cancel}
        />
      )
    case 'widget-room':
      return (
        <RoomPickDialog
          title={t(`dashboards.edit.offer.${step.offer.id}.pick`)}
          callerId={callerId}
          onPick={additions.pickWidgetRoom}
          onClose={cancel}
        />
      )
    case 'section':
      return (
        <NameDialog
          heading={t('dashboards.edit.newSection')}
          start={{ title: '', icon: null }}
          nameNeeded={false}
          doneLabel={t('dashboards.edit.addDone')}
          onDone={({ title, icon }) =>
            additions.addSection({ title, ...(icon !== null && { icon }) })
          }
          onClose={cancel}
        />
      )
  }
}

type SettingsProps = EditorDialogsProps & {
  readonly widgetId: string
  readonly deviceId: number | undefined
}

function WidgetSettingsDialog(props: SettingsProps): ReactNode {
  const { widgetId, deviceId, callerId, editor, breakpoint, isAdmin, onAsk, onClose } = props
  const [cellPx] = useState(props.cellPx)
  const tiles = usePageTilesContext()
  const labelOf = useWidgetLabel(tiles)
  const registry = useOptionalWidgetRegistry()
  const { draft, page, edit } = editor
  const widget = page.sections.flatMap((one) => one.widgets).find(({ id }) => id === widgetId)
  const shown = deviceId ?? widget?.devices[0]
  const read = shown === undefined ? undefined : tiles.tileOf(shown)
  const scaleOf = useScaleOfTile(read?.status === 'ok' ? [read.tile] : [])
  const { layout } = layoutFor(page, breakpoint)
  const section = layout.sections.find(({ widgets }) => widgets.some(({ id }) => id === widgetId))
  const item = section?.widgets.find(({ id }) => id === widgetId)
  if (!widget || !section || !item) return null
  const common = {
    widget,
    name: labelOf(widget),
    ownName: labelOf({ ...widget, config: withSetting(widget.config, 'title', '') }),
    pages: draft.content.pages.filter(({ id }) => id !== page.id),
    editing: { callerId, dashboardId: draft.id, isAdmin, breakpoint },
    onClose,
  }
  if (widget.source === 'addon') {
    const addon = readAddonWidget(registry, widget.widgetId)
    if (addon.status !== 'ok') return null
    return (
      <AddonWidgetSettings
        {...common}
        entry={addon.entry}
        onDone={(content) => {
          edit({ type: 'configure', widgetId, ...content })
          onClose()
        }}
      />
    )
  }
  return (
    <WidgetSettings
      {...common}
      size={{ w: item.w, h: item.h }}
      columns={section.w}
      styling={{
        scaleOf,
        cellPx,
        onDevice: (next) => onAsk({ kind: 'settings', widgetId, deviceId: next }),
      }}
      onDone={({ size: { w, h }, ...content }) => {
        edit({ type: 'configure', widgetId, ...content })
        // One with a style is refitted on every page size by the sizes it brings.
        if (content.sizes === undefined && (w !== item.w || h !== item.h)) {
          const rect = { x: Math.min(item.x, section.w - w), y: item.y, w, h }
          edit({ type: 'resize', breakpoint, target: { kind: 'widget', id: widgetId }, rect })
        }
        onClose()
      }}
    />
  )
}

export function EditorDialogs(props: EditorDialogsProps): ReactNode {
  const { question, editor, breakpoint, onClose } = props
  const { t } = useTranslation()
  const { edit, showPage } = editor
  switch (question?.kind) {
    case undefined:
      return <AdditionDialog {...props} />
    case 'settings':
      return (
        <WidgetSettingsDialog
          {...props}
          widgetId={question.widgetId}
          deviceId={question.deviceId}
        />
      )
    case 'chip': {
      const { chipId, start } = question
      const chips = editor.page.chips ?? []
      return (
        <ChipDialog
          callerId={props.callerId}
          id={chipId}
          start={start}
          onDevice={(deviceId) => props.onAsk({ ...question, deviceId })}
          onDone={(chip) => {
            const stored = start
              ? chips.map((one) => (one.id === chipId ? chip : one))
              : [...chips, chip]
            edit({ type: 'set-chips', pageId: editor.page.id, chips: stored })
            onClose()
          }}
          onClose={onClose}
        />
      )
    }
    case 'new-page':
      return (
        <NameDialog
          heading={t('dashboards.edit.newPage')}
          start={{ title: '', icon: null }}
          nameNeeded
          doneLabel={t('dashboards.edit.addDone')}
          onDone={({ title, icon }) => {
            const page = { id: newId(), title, ...(icon !== null && { icon }) }
            edit({ type: 'add-page', page, breakpoint })
            showPage(page.id)
            onClose()
          }}
          onClose={onClose}
        />
      )
    case 'rename': {
      const { target, start } = question
      return (
        <NameDialog
          heading={t(`dashboards.edit.rename.${target.kind}`)}
          start={start}
          nameNeeded={target.kind !== 'section'}
          doneLabel={t('dashboards.edit.done')}
          onDone={({ title, icon, background }) => {
            if (title !== start.title) edit({ type: 'rename', target, title })
            if (icon !== start.icon) edit({ type: 'set-icon', target, icon })
            // One this version does not know stays, unless another is chosen.
            if (
              target.kind === 'page' &&
              background !== undefined &&
              background !== start.background
            ) {
              edit({ type: 'set-background', pageId: target.id, background })
            }
            onClose()
          }}
          onClose={onClose}
        />
      )
    }
  }
}
