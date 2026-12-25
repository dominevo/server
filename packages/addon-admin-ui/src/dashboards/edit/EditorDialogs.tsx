/** The one dialog the editor has open: a question of the catalogue, a name, or settings. */
import type { DashboardBreakpoint } from '@dominevo/types/client'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  useOptionalWidgetRegistry,
} from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../data/page-tiles'
import { layoutFor } from '../model/derive'
import type { RenameTarget } from '../model/draft'
import { newId } from '../model/new-id'
import { readAddonWidget, useWidgetLabel } from '../widgets/use-addon-widgets'
import { AddonWidgetSettings } from './AddonWidgetSettings'
import { Catalogue } from './Catalogue'
import { NameDialog, type NamedLabel } from './NameDialog'
import { DevicePickDialog, RoomPickDialog } from './PickDialogs'
import type { Additions } from './use-additions'
import type { Editor } from './use-editor'
import { WidgetSettings } from './WidgetSettings'

/** What is asked beside what the catalogue asks. */
export type EditorQuestion =
  | { readonly kind: 'rename'; readonly target: RenameTarget; readonly start: NamedLabel }
  | { readonly kind: 'new-page' }
  | { readonly kind: 'settings'; readonly widgetId: string }

export interface EditorDialogsProps {
  readonly callerId: string
  readonly isAdmin: boolean
  readonly editor: Editor
  readonly additions: Additions
  readonly breakpoint: DashboardBreakpoint
  readonly question: EditorQuestion | null
  readonly onClose: () => void
}

function CatalogueSheet(props: EditorDialogsProps): ReactNode {
  const { additions, isAdmin } = props
  const { t } = useTranslation()
  const { target, cancel } = additions
  const section = target?.title ?? ''
  const title = section === '' ? t('dashboards.edit.add') : t('dashboards.edit.addTo', { section })
  const catalogue = (
    <Catalogue
      isAdmin={isAdmin}
      onPickOffer={additions.pickOffer}
      onPickRoom={additions.askRoom}
      onAddSection={additions.askSection}
    />
  )
  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent width="sm" placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>{catalogue}</DialogBody>
      </DialogContent>
    </Dialog>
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
      return <CatalogueSheet {...props} />
    case 'device':
      return <DevicePickDialog offer={step.offer} onPick={additions.pickDevice} onClose={cancel} />
    case 'room':
      return <RoomPickDialog callerId={callerId} onPick={additions.pickRoom} onClose={cancel} />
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

type SettingsProps = EditorDialogsProps & { readonly widgetId: string }

function SettingsDialog(props: SettingsProps): ReactNode {
  const { widgetId, editor, breakpoint, isAdmin, onClose } = props
  const labelOf = useWidgetLabel(usePageTilesContext())
  const registry = useOptionalWidgetRegistry()
  const { page, edit } = editor
  const widget = page.sections.flatMap((one) => one.widgets).find(({ id }) => id === widgetId)
  const { layout } = layoutFor(page, breakpoint)
  const section = layout.sections.find(({ widgets }) => widgets.some(({ id }) => id === widgetId))
  const item = section?.widgets.find(({ id }) => id === widgetId)
  if (!widget || !section || !item) return null
  if (widget.source === 'addon') {
    const read = readAddonWidget(registry, widget.widgetId)
    if (read.status !== 'ok') return null
    return (
      <AddonWidgetSettings
        widget={widget}
        entry={read.entry}
        name={labelOf(widget)}
        onClose={onClose}
        onDone={(content) => {
          edit({ type: 'configure', widgetId, ...content })
          onClose()
        }}
      />
    )
  }
  return (
    <WidgetSettings
      widget={widget}
      name={labelOf(widget)}
      size={{ w: item.w, h: item.h }}
      columns={section.w}
      isAdmin={isAdmin}
      onClose={onClose}
      onDone={({ config, devices, size: { w, h } }) => {
        edit({ type: 'configure', widgetId, config, devices })
        if (w !== item.w || h !== item.h) {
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
      return <SettingsDialog {...props} widgetId={question.widgetId} />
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
          onDone={({ title, icon }) => {
            if (title !== start.title) edit({ type: 'rename', target, title })
            if (icon !== start.icon) edit({ type: 'set-icon', target, icon })
            onClose()
          }}
          onClose={onClose}
        />
      )
    }
  }
}
