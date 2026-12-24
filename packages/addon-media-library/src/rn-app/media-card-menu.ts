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

/** The props a card's pressable spreads; `label` is what a screen reader calls the action. */
export function cardMenuProps(open: () => void, label: string): CardMenuProps {
  return {
    onLongPress: open,
    onContextMenu: (event) => {
      event.preventDefault()
      open()
    },
    accessibilityActions: [{ name: CARD_MENU_ACTION, label }],
    onAccessibilityAction: (event) => {
      if (event.nativeEvent.actionName === CARD_MENU_ACTION) open()
    },
  }
}
