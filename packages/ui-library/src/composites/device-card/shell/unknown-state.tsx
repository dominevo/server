import { type UiTextFn } from '../../../contexts/ui-text'
import { type ColumnItem, columnButton } from './column-items'

/** The state word of a card whose capability is bound but whose state is not known. */
export function unknownStateLabel(t: UiTextFn): string {
  return t('uiLibrary.deviceCard.unknownState', 'State unknown')
}

/**
 * With no state there is no toggle: both directions are offered, on and off
 * (planning#1465). `idPrefix` is the card's test id stem (`dc-plug` gives
 * `dc-plug-on` and `dc-plug-off`).
 */
export function unknownPowerItems(
  idPrefix: string,
  onPower: (on: boolean) => void,
  t: UiTextFn,
): readonly ColumnItem[] {
  return [
    columnButton('power-on', {
      glyph: 'power',
      label: t('uiLibrary.deviceCard.turnOn', 'Turn on'),
      caption: t('uiLibrary.deviceCard.powerOnShort', 'On'),
      testId: `${idPrefix}-on`,
      onPress: () => onPower(true),
    }),
    columnButton('power-off', {
      glyph: 'power',
      label: t('uiLibrary.deviceCard.turnOff', 'Turn off'),
      caption: t('uiLibrary.deviceCard.powerOffShort', 'Off'),
      testId: `${idPrefix}-off`,
      onPress: () => onPower(false),
    }),
  ]
}
