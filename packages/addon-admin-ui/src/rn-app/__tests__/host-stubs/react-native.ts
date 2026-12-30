/** Stands for the host's `react-native` in the specs: DOM elements, enough to read and press the screens. */
import { createElement, type ReactElement, type ReactNode } from 'react'

interface Props {
  readonly children?: ReactNode
  readonly testID?: string
  readonly onPress?: () => void
  readonly accessibilityRole?: string
  readonly accessibilityState?: { readonly selected?: boolean }
}

const element =
  (tag: string) =>
  ({ children, testID, onPress, accessibilityRole, accessibilityState }: Props): ReactElement =>
    createElement(
      tag,
      {
        'data-testid': testID,
        role: accessibilityRole,
        'aria-selected': accessibilityState?.selected,
        onClick: onPress,
      },
      children,
    )

export const View = element('div')
export const Text = element('span')
export const Pressable = element('button')
export const ScrollView = element('div')
export const StyleSheet = { create: <T>(styles: T): T => styles }
export const useWindowDimensions = (): { width: number; height: number } => ({
  width: 390,
  height: 844,
})
