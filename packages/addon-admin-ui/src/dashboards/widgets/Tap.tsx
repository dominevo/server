/**
 * What pressing a widget does: what was chosen for it, else the card of its device. The controls the
 * widget draws keep working: only a press beside them counts.
 */
import type { DashboardWidget, DashboardWidgetTap } from '@dominevo/types/client'
import { cn } from '@dominevo/ui-library'
import { createContext, type ReactNode, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { useTile } from '../data/page-tiles'
import { PressTarget, usePress } from './press'

export interface WidgetTaps {
  /** `undefined` for a page this dashboard does not have. */
  readonly pageTitle: (pageId: string) => string | undefined
  readonly openPage: (pageId: string) => void
  /** The card of a device for administrators, its detail for everyone else. */
  readonly openDevice: (deviceId: number) => void
}

/** Absent in the editor, where a widget is a picture of itself. */
export const WidgetTapsContext = createContext<WidgetTaps | null>(null)

export interface Opening {
  readonly label: string
  readonly open: () => void
}

/** `null` in the editor. */
export function useCardOpening(deviceId: number | undefined, name: string): Opening | null {
  const { t } = useTranslation()
  const taps = useContext(WidgetTapsContext)
  if (!taps || deviceId === undefined) return null
  return { label: t('dashboards.tap.device', { name }), open: () => taps.openDevice(deviceId) }
}

/** What a press beside the controls of the cell does, for one that is all a control. */
export const CellOpeningContext = createContext<Opening | null>(null)

interface OpeningOptions {
  readonly tap: DashboardWidgetTap | undefined
  readonly deviceId: number | undefined
  readonly name: string
  /** The hub gave this person the device. A press that only refuses is no press. */
  readonly known: boolean
  readonly usual: TapCellProps['usual']
}

function useOpening(options: OpeningOptions): Opening | null {
  const { tap, deviceId, name, known, usual } = options
  const { t } = useTranslation()
  const taps = useContext(WidgetTapsContext)
  const opening = useCardOpening(deviceId, name)
  const card = known ? opening : null
  if (!taps) return null
  if (tap === undefined) return usual === 'card' ? card : null
  switch (tap.kind) {
    case 'page': {
      const { pageId } = tap
      const title = taps.pageTitle(pageId)
      if (title === undefined) return null
      return { label: t('dashboards.tap.page', { title }), open: () => taps.openPage(pageId) }
    }
    case 'device':
      return card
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
  const [deviceId] = widget.devices
  const known = useTile(deviceId).status === 'ok'
  const opening = useOpening({
    tap: widget.tap,
    deviceId,
    name,
    known,
    usual,
  })
  const press = usePress(() => opening?.open())
  return (
    // The same element with and without a press: a widget keeps its state when its device answers.
    <div
      className={cn('relative h-full', opening && 'cursor-pointer')}
      {...(opening !== null && press)}
    >
      <CellOpeningContext.Provider value={opening}>{children}</CellOpeningContext.Provider>
      {opening && (
        <PressTarget label={opening.label} onPress={opening.open} className="rounded-2xl" />
      )}
    </div>
  )
}
