/**
 * The slice of the host's shared modules this app uses. The host provides the real modules at
 * runtime; these declarations only type the calls (and the few names the kit's types import).
 * Adding a prop here is the review point for "does the host module really take it".
 */
declare module 'react-native' {
  import type { ComponentType, ReactNode } from 'react'

  export type StyleProp<T> = T | readonly StyleProp<T>[] | null | undefined | false

  export interface ViewStyle {
    readonly flex?: number
    readonly flexGrow?: number
    readonly flexShrink?: number
    readonly flexDirection?: 'row' | 'column'
    readonly flexWrap?: 'wrap' | 'nowrap'
    readonly alignItems?: 'center' | 'flex-start' | 'flex-end' | 'stretch' | 'baseline'
    readonly alignSelf?: 'center' | 'flex-start' | 'flex-end' | 'stretch'
    readonly justifyContent?: 'center' | 'flex-start' | 'flex-end' | 'space-between'
    readonly gap?: number
    readonly padding?: number
    readonly paddingHorizontal?: number
    readonly paddingVertical?: number
    readonly paddingTop?: number
    readonly paddingBottom?: number
    readonly paddingLeft?: number
    readonly paddingRight?: number
    readonly margin?: number
    readonly marginTop?: number
    readonly marginHorizontal?: number
    readonly marginBottom?: number
    readonly maxWidth?: number | `${number}%`
    readonly minWidth?: number
    readonly minHeight?: number
    readonly maxHeight?: number
    readonly height?: number | `${number}%`
    readonly width?: number | `${number}%`
    readonly position?: 'absolute' | 'relative'
    readonly top?: number
    readonly right?: number
    readonly bottom?: number
    readonly left?: number
    readonly opacity?: number
    readonly overflow?: 'hidden' | 'visible'
    readonly backgroundColor?: string
    readonly borderRadius?: number
    readonly borderTopLeftRadius?: number
    readonly borderTopRightRadius?: number
    readonly borderBottomWidth?: number
    readonly borderWidth?: number
    readonly borderStyle?: 'solid' | 'dashed'
    readonly borderColor?: string
    readonly pointerEvents?: 'none' | 'auto' | 'box-none' | 'box-only'
    readonly aspectRatio?: number
    readonly transform?: readonly (
      | { readonly translateX: number }
      | { readonly translateY: number }
      | { readonly scale: number }
    )[]
  }
  export interface TextStyle extends ViewStyle {
    readonly color?: string
    readonly fontSize?: number
    readonly lineHeight?: number
    readonly fontWeight?: '500' | '600' | '700'
    readonly textAlign?: 'left' | 'center' | 'right'
  }

  export interface ViewProps {
    readonly style?: StyleProp<ViewStyle>
    readonly testID?: string
    readonly children?: ReactNode
    readonly accessible?: boolean
    readonly accessibilityRole?:
      | 'tab'
      | 'button'
      | 'checkbox'
      | 'header'
      | 'text'
      | 'image'
      | 'adjustable'
      | 'progressbar'
    readonly accessibilityLiveRegion?: 'polite'
    readonly accessibilityLabel?: string
    readonly accessibilityState?: {
      readonly selected?: boolean
      readonly checked?: boolean
      readonly disabled?: boolean
      readonly expanded?: boolean
    }
    readonly accessibilityValue?: {
      readonly min?: number
      readonly max?: number
      readonly now?: number
    }
    readonly onLayout?: (event: LayoutChangeEvent) => void
    readonly accessibilityActions?: readonly { readonly name: string; readonly label: string }[]
    readonly onAccessibilityAction?: (event: AccessibilityActionEvent) => void
  }
  export interface TextProps {
    readonly onLayout?: (event: LayoutChangeEvent) => void
    readonly style?: StyleProp<TextStyle>
    readonly numberOfLines?: number
    readonly maxFontSizeMultiplier?: number
    readonly accessibilityRole?: 'header' | 'text' | 'alert'
    readonly testID?: string
    readonly children?: ReactNode
  }
  export interface PressEvent {
    /** From the left edge of what was touched. */
    readonly nativeEvent: {
      readonly locationX?: number
      readonly offsetX?: number
      /** From the corner of the page. */
      readonly pageX?: number
      readonly pageY?: number
    }
  }
  export interface PressableProps extends ViewProps {
    readonly onPress?: (event?: PressEvent) => void
    readonly onLongPress?: () => void
    /** A finger down on it, and lifted from it or slid off. */
    readonly onPressIn?: () => void
    readonly onPressOut?: () => void
    /** Where a press begins, with a mouse too: a browser tells it, a phone may not. */
    readonly onPointerDown?: (event: PressEvent) => void
    readonly disabled?: boolean
    readonly hitSlop?: number
  }
  export interface ScrollViewProps extends ViewProps {
    readonly horizontal?: boolean
    readonly scrollEnabled?: boolean
    /** A list inside the page: it scrolls on its own on Android too. */
    readonly nestedScrollEnabled?: boolean
    readonly showsHorizontalScrollIndicator?: boolean
    readonly contentContainerStyle?: StyleProp<ViewStyle>
  }
  export interface ImageProps {
    readonly source: {
      readonly uri: string
      readonly headers?: Readonly<Record<string, string>>
    }
    readonly onError?: () => void
    readonly style?: StyleProp<ViewStyle>
  }
  export interface AccessibilityActionEvent {
    readonly nativeEvent: { readonly actionName: string }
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
  export const Image: ComponentType<ImageProps>
  export const ActivityIndicator: ComponentType<{ readonly color?: string }>
  export const StyleSheet: {
    create<T extends Readonly<Record<string, ViewStyle | TextStyle>>>(styles: T): T
  }
  export const AppState: {
    addEventListener(type: 'change', listener: (state: string) => void): { remove(): void }
  }
  export function useWindowDimensions(): {
    readonly width: number
    readonly height: number
    readonly fontScale: number
  }
}

declare module 'react-native-svg' {
  import type { ComponentType, ReactNode } from 'react'

  export const Svg: ComponentType<{
    readonly width: number
    readonly height: number
    readonly children?: ReactNode
  }>
  export const Path: ComponentType<{
    readonly d: string
    readonly stroke: string
    readonly strokeWidth: number
    readonly strokeLinecap?: 'round'
    readonly fill?: string
  }>
}

declare module 'expo-linear-gradient' {
  import type { ComponentType } from 'react'
  import type { StyleProp, ViewStyle } from 'react-native'

  export const LinearGradient: ComponentType<{
    readonly colors: readonly [string, string, ...string[]]
    readonly style?: StyleProp<ViewStyle>
  }>
}
