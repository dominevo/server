/**
 * The slice of the host's shared `react-native` module this app uses. The host provides the real module
 * at runtime; these declarations only type the calls (and the few names the kit's types import).
 * Adding a prop here is the review point for "does the host module really take it".
 */
declare module 'react-native' {
  import type { ComponentType, ReactNode } from 'react'

  export type StyleProp<T> = T | readonly StyleProp<T>[] | null | undefined | false

  export interface ViewStyle {
    readonly flex?: number
    readonly flexGrow?: number
    readonly flexDirection?: 'row' | 'column'
    readonly alignItems?: 'center' | 'flex-start' | 'flex-end' | 'stretch'
    readonly gap?: number
    readonly padding?: number
    readonly paddingHorizontal?: number
    readonly paddingVertical?: number
    readonly maxWidth?: number
    readonly minHeight?: number
    readonly height?: number
    readonly width?: number
    readonly backgroundColor?: string
    readonly borderRadius?: number
  }
  export interface TextStyle extends ViewStyle {
    readonly color?: string
    readonly fontSize?: number
    readonly fontWeight?: '500' | '600' | '700'
  }

  export interface ViewProps {
    readonly style?: StyleProp<ViewStyle>
    readonly testID?: string
    readonly children?: ReactNode
  }
  export interface TextProps {
    readonly style?: StyleProp<TextStyle>
    readonly numberOfLines?: number
    readonly accessibilityRole?: 'header' | 'text'
    readonly testID?: string
    readonly children?: ReactNode
  }
  export interface PressableProps extends ViewProps {
    readonly onPress: () => void
    readonly accessibilityRole?: 'tab' | 'button'
    readonly accessibilityState?: { readonly selected?: boolean }
  }
  export interface ScrollViewProps extends ViewProps {
    readonly horizontal?: boolean
    readonly showsHorizontalScrollIndicator?: boolean
    readonly contentContainerStyle?: StyleProp<ViewStyle>
  }
  export interface LayoutChangeEvent {
    readonly nativeEvent: {
      readonly layout: { readonly width: number; readonly height: number }
    }
  }

  export const View: ComponentType<ViewProps>
  export const Text: ComponentType<TextProps>
  export const Pressable: ComponentType<PressableProps>
  export const ScrollView: ComponentType<ScrollViewProps>
  export const StyleSheet: {
    create<T extends Readonly<Record<string, ViewStyle | TextStyle>>>(styles: T): T
  }
  export function useWindowDimensions(): { readonly width: number; readonly height: number }
}
