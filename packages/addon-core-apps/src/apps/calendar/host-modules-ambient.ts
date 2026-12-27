/**
 * The slice of the host's shared modules the Calendar app uses. The host provides the real modules at
 * runtime (`HOST_API = 25`); these declarations only type the calls. Adding a prop here is the review point
 * for "does the host module really take it".
 */
declare module 'react-native' {
  import type { ComponentType, ForwardRefExoticComponent, ReactNode, RefAttributes } from 'react'

  export type StyleProp<T> = T | readonly StyleProp<T>[] | null | undefined | false
  type Size = number | string

  export interface ViewStyle {
    readonly flex?: number
    readonly flexDirection?: 'row' | 'column'
    readonly flexWrap?: 'wrap' | 'nowrap'
    readonly flexShrink?: number
    readonly flexGrow?: number
    readonly width?: Size
    readonly height?: Size
    readonly minWidth?: Size
    readonly maxWidth?: Size
    readonly maxHeight?: Size
    readonly padding?: number
    readonly paddingTop?: number
    readonly paddingBottom?: number
    readonly paddingLeft?: number
    readonly paddingRight?: number
    readonly paddingHorizontal?: number
    readonly paddingVertical?: number
    readonly marginTop?: number
    readonly marginBottom?: number
    readonly gap?: number
    readonly columnGap?: number
    readonly backgroundColor?: string
    readonly borderRadius?: number
    readonly borderWidth?: number
    readonly borderTopWidth?: number
    readonly borderLeftWidth?: number
    readonly borderRightWidth?: number
    readonly borderLeftColor?: string
    readonly borderTopColor?: string
    readonly borderRightColor?: string
    readonly borderColor?: string
    readonly borderBottomColor?: string
    readonly borderBottomWidth?: number
    readonly overflow?: 'hidden' | 'visible'
    readonly position?: 'absolute' | 'relative'
    readonly top?: number
    readonly bottom?: number
    readonly left?: number
    readonly right?: number
    readonly justifyContent?: 'center' | 'flex-start' | 'flex-end' | 'space-between'
    readonly alignItems?: 'center' | 'flex-start' | 'flex-end' | 'stretch'
    readonly alignSelf?: 'center' | 'flex-start' | 'flex-end' | 'stretch'
  }
  export interface TextStyle extends ViewStyle {
    readonly color?: string
    readonly fontSize?: number
    readonly fontWeight?: 'normal' | 'bold' | '500' | '600' | '700'
    readonly lineHeight?: number
    readonly textAlign?: 'left' | 'center' | 'right'
    readonly textTransform?: 'uppercase' | 'lowercase' | 'none'
    readonly fontVariant?: readonly 'tabular-nums'[]
    readonly textDecorationLine?: 'none' | 'underline'
  }

  export interface LayoutRectangle {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  export interface LayoutChangeEvent {
    readonly nativeEvent: { readonly layout: LayoutRectangle }
  }

  export interface AccessibilityProps {
    readonly accessibilityRole?: 'button' | 'header' | 'link'
    readonly accessibilityLabel?: string
    readonly accessibilityState?: { readonly selected?: boolean; readonly disabled?: boolean }
    readonly testID?: string
  }
  export interface ViewProps extends AccessibilityProps {
    readonly style?: StyleProp<ViewStyle>
    readonly children?: ReactNode
    readonly onLayout?: (e: LayoutChangeEvent) => void
  }
  export interface TextProps extends AccessibilityProps {
    readonly style?: StyleProp<TextStyle>
    readonly numberOfLines?: number
    readonly onPress?: (() => void) | undefined
    readonly children?: ReactNode
  }
  export interface PressableProps extends AccessibilityProps {
    readonly style?:
      | StyleProp<ViewStyle>
      | ((state: { readonly pressed: boolean }) => StyleProp<ViewStyle>)
    readonly children?: ReactNode
    readonly onPress?: () => void
    readonly onPressIn?: () => void
    readonly onPressOut?: () => void
    readonly hitSlop?: number
  }
  export interface NativeSyntheticEvent<T> {
    readonly nativeEvent: T
  }
  /** Where a scroller is: how far it moved, how much it shows, how much there is. */
  export interface NativeScrollEvent {
    readonly contentOffset: { readonly x: number; readonly y: number }
    readonly layoutMeasurement: { readonly width: number; readonly height: number }
    readonly contentSize: { readonly width: number; readonly height: number }
  }
  export interface ScrollViewProps {
    readonly style?: StyleProp<ViewStyle>
    readonly contentContainerStyle?: StyleProp<ViewStyle>
    readonly horizontal?: boolean
    readonly showsHorizontalScrollIndicator?: boolean
    readonly keyboardShouldPersistTaps?: 'always' | 'never' | 'handled'
    readonly onLayout?: (e: LayoutChangeEvent) => void
    readonly onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void
    readonly scrollEventThrottle?: number
    readonly onContentSizeChange?: (width: number, height: number) => void
    readonly testID?: string
    readonly children?: ReactNode
  }
  /** What a ref to a scroller can do. */
  export interface ScrollViewHandle {
    readonly scrollTo: (to: {
      readonly x?: number
      readonly y?: number
      readonly animated?: boolean
    }) => void
  }

  export const View: ComponentType<ViewProps>
  export const Text: ComponentType<TextProps>
  export const Pressable: ComponentType<PressableProps>
  export const ScrollView: ForwardRefExoticComponent<
    ScrollViewProps & RefAttributes<ScrollViewHandle>
  >
  export const StyleSheet: {
    readonly hairlineWidth: number
    readonly create: <T extends Readonly<Record<string, ViewStyle | TextStyle>>>(styles: T) => T
  }
  export const Platform: { readonly OS: string }
  export const Linking: { readonly openURL: (url: string) => Promise<unknown> }
  export const PixelRatio: { readonly getFontScale: () => number }
}

declare module 'react-native-safe-area-context' {
  export interface EdgeInsets {
    readonly top: number
    readonly bottom: number
    readonly left: number
    readonly right: number
  }
  export function useSafeAreaInsets(): EdgeInsets
}

declare module '@react-navigation/native' {
  import type { ComponentType, ReactNode, Ref } from 'react'

  export interface NavigationRouteState {
    readonly index: number
    readonly routes: readonly { readonly name: string; readonly params?: object }[]
  }
  /** The imperative handle of a container ref: what the Back handler reads. */
  export interface NavigationContainerRefHandle {
    readonly isReady: () => boolean
    readonly canGoBack: () => boolean
    readonly goBack: () => void
  }
  export interface NavigationContainerProps {
    readonly ref?: Ref<NavigationContainerRefHandle>
    readonly initialState?: NavigationRouteState
    readonly children?: ReactNode
  }
  export const NavigationContainer: ComponentType<NavigationContainerProps>
  /** The navigation object of a screen, typed by the caller's own route map. */
  export function useNavigation<TNavigation>(): TNavigation
  /** Whether the screen is the one on top of its stack. */
  export function useIsFocused(): boolean
}

declare module '@react-navigation/native-stack' {
  import type { ComponentType, ReactNode } from 'react'

  export interface NativeStackScreenOptions {
    readonly headerShown?: boolean
    readonly animation?: 'default' | 'fade' | 'none' | 'slide_from_right'
    readonly contentStyle?: { readonly backgroundColor?: string }
  }
  export interface StackNavigatorProps {
    readonly initialRouteName?: string
    readonly screenOptions?: NativeStackScreenOptions
    readonly children?: ReactNode
  }
  export interface StackScreenProps {
    readonly name: string
    readonly component: ComponentType
    readonly options?: NativeStackScreenOptions
  }
  export interface NativeStack {
    readonly Navigator: ComponentType<StackNavigatorProps>
    readonly Screen: (props: StackScreenProps) => ReactNode
  }
  export function createNativeStackNavigator(): NativeStack
}
