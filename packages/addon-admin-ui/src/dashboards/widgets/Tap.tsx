/**
 * What pressing a widget does: what was chosen for it, else the card of its device. The controls the
 * widget draws keep working: only a press beside them counts.
 */
import type { DashboardWidget, DashboardWidgetTap } from '@dominevo/types/client'
import {
  cn,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  useDeviceQuickDetailOpen,
} from '@dominevo/ui-library'
import { createContext, type ReactNode, useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTile } from '../data/page-tiles'
import { PressTarget, usePress } from './press'

export interface WidgetTaps {
  /** `undefined` for a page this dashboard does not have. */
  readonly pageTitle: (pageId: string) => string | undefined
  readonly openPage: (pageId: string) => void
  /** The hub shows the card of a device to admins only. */
  readonly mayOpenDevice: boolean
}

/** Absent in the editor, where a widget is a picture of itself. */
export const WidgetTapsContext = createContext<WidgetTaps | null>(null)

interface NoCardProps {
  readonly name: string
  readonly onClose: () => void
}

function NoCard({ name, onClose }: NoCardProps): ReactNode {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="sm" placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <p className="text-sm text-foreground-muted">{t('dashboards.tile.unavailable')}</p>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

export interface Opening {
  readonly label: string
  readonly open: () => void
}

/** `null` in the editor, and for who may not see the card: a press that only refuses is no press. */
export function useCardOpening(deviceId: number | undefined, name: string): Opening | null {
  const { t } = useTranslation()
  const mayOpen = useContext(WidgetTapsContext)?.mayOpenDevice === true
  const openDevice = useDeviceQuickDetailOpen()
  if (!mayOpen || openDevice === null || deviceId === undefined) return null
  return { label: t('dashboards.tap.device', { name }), open: () => openDevice(deviceId) }
}

interface OpeningOptions {
  readonly tap: DashboardWidgetTap | undefined
  readonly deviceId: number | undefined
  readonly name: string
  /** Its device has a card to open when nothing was chosen. */
  readonly opensCard: boolean
  readonly onNoCard: () => void
}

function useOpening(options: OpeningOptions): Opening | null {
  const { tap, deviceId, name, opensCard, onNoCard } = options
  const { t } = useTranslation()
  const taps = useContext(WidgetTapsContext)
  const card = useCardOpening(deviceId, name)
  if (!taps) return null
  if (tap === undefined) return opensCard ? card : null
  switch (tap.kind) {
    case 'page': {
      const { pageId } = tap
      const title = taps.pageTitle(pageId)
      if (title === undefined) return null
      return { label: t('dashboards.tap.page', { title }), open: () => taps.openPage(pageId) }
    }
    case 'device':
      if (deviceId === undefined) return null
      // It was chosen, so a press is expected to do something: it says why it cannot.
      return card ?? { label: t('dashboards.tap.device', { name }), open: onNoCard }
    default:
      return null
  }
}

export interface TapCellProps {
  readonly widget: DashboardWidget
  readonly name: string
  /** What the widget usually does with a press: open the card of its device, or something of its own. */
  readonly usual: 'card' | 'own'
  readonly children: ReactNode
}

export function TapCell({ widget, name, usual, children }: TapCellProps): ReactNode {
  const [noCard, setNoCard] = useState(false)
  const [deviceId] = widget.devices
  const known = useTile(deviceId).status === 'ok'
  const opening = useOpening({
    tap: widget.tap,
    deviceId,
    name,
    opensCard: usual === 'card' && known,
    onNoCard: () => setNoCard(true),
  })
  const press = usePress(() => opening?.open())
  return (
    // The same element with and without a press: a widget keeps its state when its device answers.
    <div
      className={cn('relative h-full', opening && 'cursor-pointer')}
      {...(opening !== null && press)}
    >
      {children}
      {opening && (
        <PressTarget label={opening.label} onPress={opening.open} className="rounded-2xl" />
      )}
      {noCard && <NoCard name={name} onClose={() => setNoCard(false)} />}
    </div>
  )
}
