/**
 * What pressing a widget does, when something else than usual was chosen for it. The controls the
 * widget draws keep working: only a press beside them counts.
 */
import type { DashboardWidget, DashboardWidgetTap } from '@dominevo/types/client'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  useDeviceQuickDetailOpen,
} from '@dominevo/ui-library'
import { createContext, type MouseEvent, type ReactNode, useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'

export interface WidgetTaps {
  /** `undefined` for a page this dashboard does not have. */
  readonly pageTitle: (pageId: string) => string | undefined
  readonly openPage: (pageId: string) => void
  /** The hub shows the card of a device to admins only. */
  readonly mayOpenDevice: boolean
}

/** Absent in the editor, where a widget is a picture of itself. */
export const WidgetTapsContext = createContext<WidgetTaps | null>(null)

const PRESSABLE =
  'a, button, input, select, textarea, label, summary, video, [role="button"], [role="link"], [role="slider"], [role="switch"], [role="tab"], [role="checkbox"], [role="combobox"], [contenteditable="true"]'

/** What a widget opens over the page is not in its cell, though its presses arrive here. */
function besideControls({ currentTarget, target }: MouseEvent<HTMLElement>): boolean {
  return (
    target instanceof Element &&
    currentTarget.contains(target) &&
    target.closest(PRESSABLE) === null
  )
}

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

interface Opening {
  readonly label: string
  readonly open: () => void
}

interface OpeningOptions {
  readonly tap: DashboardWidgetTap | undefined
  readonly deviceId: number | undefined
  readonly name: string
  readonly onNoCard: () => void
}

function useOpening({ tap, deviceId, name, onNoCard }: OpeningOptions): Opening | null {
  const { t } = useTranslation()
  const taps = useContext(WidgetTapsContext)
  const openDevice = useDeviceQuickDetailOpen()
  if (!taps) return null
  switch (tap?.kind) {
    case 'page': {
      const { pageId } = tap
      const title = taps.pageTitle(pageId)
      if (title === undefined) return null
      return { label: t('dashboards.tap.page', { title }), open: () => taps.openPage(pageId) }
    }
    case 'device': {
      if (deviceId === undefined) return null
      const mayOpen = taps.mayOpenDevice && openDevice !== null
      return {
        label: t('dashboards.tap.device', { name }),
        open: () => (mayOpen ? openDevice(deviceId) : onNoCard()),
      }
    }
    default:
      return null
  }
}

export interface TapCellProps {
  readonly widget: DashboardWidget
  readonly name: string
  readonly children: ReactNode
}

export function TapCell({ widget, name, children }: TapCellProps): ReactNode {
  const [noCard, setNoCard] = useState(false)
  const opening = useOpening({
    tap: widget.tap,
    deviceId: widget.devices[0],
    name,
    onNoCard: () => setNoCard(true),
  })
  if (!opening) return children
  const { label, open } = opening
  return (
    <div
      className="relative h-full cursor-pointer"
      onClick={(event) => besideControls(event) && open()}
    >
      {children}
      {/* ui-check-ok: the whole cell for a keyboard and a screen reader; a pointer presses the cell */}
      <button
        type="button"
        aria-label={label}
        onClick={open}
        className="pointer-events-none absolute inset-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      />
      {noCard && <NoCard name={name} onClose={() => setNoCard(false)} />}
    </div>
  )
}
