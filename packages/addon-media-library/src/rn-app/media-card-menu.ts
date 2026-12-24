/**
 * media-card-menu — every way a card's own menu is reached. A long press is all a touch screen
 * needs, but it does not exist for a mouse, a keyboard or a screen reader: the same menu also opens
 * from the secondary click and the keyboard's menu key (the browser's `contextmenu`, whose own menu
 * is held back), and from an accessibility action the screen reader offers by name. No extra
 * control is drawn on the card.
 */

/** The standard "long press" accessibility action: both platforms list it under the card. */
export const CARD_MENU_ACTION = 'longpress'

export interface CardMenuEvent {
  readonly preventDefault: () => void
}

export interface CardMenuAction {
  readonly name: string
  readonly label: string
}

export interface CardMenuActionEvent {
  readonly nativeEvent: { readonly actionName: string }
}

export interface CardMenuProps {
  readonly onLongPress: () => void
  readonly onContextMenu: (event: CardMenuEvent) => void
  readonly accessibilityActions: readonly CardMenuAction[]
  readonly onAccessibilityAction: (event: CardMenuActionEvent) => void
}

/**
 * A touch browser reports one long press twice: as the press itself and as its `contextmenu`,
 * in either order. The other report this soon after an opening is that same gesture, not a second
 * wish; two long presses, or two secondary clicks, are two wishes.
 */
export const CARD_MENU_REPEAT_MS = 1_000

type CardMenuGesture = 'press' | 'contextmenu'

interface CardMenuOpening {
  readonly at: number
  readonly by: CardMenuGesture
}

/** The last opening, whichever card: one finger opens one menu. */
let last: CardMenuOpening | null = null

/** Forget the last opening (specs only: each starts with no gesture behind it). */
export function resetCardMenuForTests(): void {
  last = null
}

/** True when `by` at `at` is the second report of the gesture that made the last opening. */
function isEcho(by: CardMenuGesture, at: number): boolean {
  if (last === null || last.by === by) return false
  const since = at - last.at
  return since >= 0 && since < CARD_MENU_REPEAT_MS
}

/** The props a card's pressable spreads; `label` is what a screen reader calls the action. */
export function cardMenuProps(
  open: () => void,
  label: string,
  now: () => number = Date.now,
): CardMenuProps {
  const ask = (by: CardMenuGesture): void => {
    const at = now()
    if (isEcho(by, at)) return
    last = { at, by }
    open()
  }
  return {
    onLongPress: () => ask('press'),
    onContextMenu: (event) => {
      // the browser's own menu is held back also when this is the echo of a long press
      event.preventDefault()
      ask('contextmenu')
    },
    accessibilityActions: [{ name: CARD_MENU_ACTION, label }],
    onAccessibilityAction: (event) => {
      if (event.nativeEvent.actionName === CARD_MENU_ACTION) open()
    },
  }
}
