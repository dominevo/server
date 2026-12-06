/**
 * The "Spegni" button on a `climate-window-open` notification (planning#975).
 *
 * One button, the vocabulary action `climate.off` (D983) on the climate the
 * event named. Like the device-fault Confirm it is offered on every rule that
 * hears the kind, so the operator never opted in per button (D47): narrowing it
 * to destinations that belong to a person is the choice made for them.
 *
 * Pure: the mint and the label are injected.
 */

import type { NcSystemEventKind, NotificationAction } from '@dominevo/types'

/** The id this button travels under. */
export const CLIMATE_WINDOW_OFF_BUTTON_ID = 'climate-window-off'
/** The vocabulary action a tap runs. */
export const CLIMATE_WINDOW_OFF_ACTION = 'climate.off'

export type ClimateWindowButtonRefusal = 'not-a-climate-window-event' | 'unowned-target'

/** Why no button was minted; `null` = one was. Exported so the caller can LOG the drop. */
export function climateWindowButtonRefusal(
  kind: NcSystemEventKind | undefined,
  recipient: { readonly ownerUserId?: string },
): ClimateWindowButtonRefusal | null {
  if (kind !== 'climate-window-open') return 'not-a-climate-window-event'
  if (recipient.ownerUserId === undefined) return 'unowned-target'
  return null
}

export function buildClimateWindowButtons(input: {
  readonly kind: NcSystemEventKind | undefined
  readonly recipient: { readonly ownerUserId?: string }
  readonly mintUrl: (actionId: string) => string
  readonly label: string
}): readonly NotificationAction[] {
  if (climateWindowButtonRefusal(input.kind, input.recipient) !== null) return []
  return [
    {
      id: CLIMATE_WINDOW_OFF_BUTTON_ID,
      label: input.label,
      url: input.mintUrl(CLIMATE_WINDOW_OFF_BUTTON_ID),
      mode: 'background',
    },
  ]
}
