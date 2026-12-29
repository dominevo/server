/**
 * The slice of the host's shared `react-native` module the Chat app uses. The host provides the real module at runtime;
 * these declarations only type the calls. Adding a prop here is the review point for "does the host module really take
 * it".
 */
declare module 'react-native' {
  import type { ComponentType, ReactNode, Ref } from 'react'

  export type StyleProp<T> = T | readonly StyleProp<T>[] | null | undefined | false
  type Size = number | string

  export interface ViewStyle {
    readonly flex?: number
    readonly flexDirection?: 'row' | 'column'
    readonly flexWrap?: 'wrap'
    readonly flexGrow?: number
    readonly flexShrink?: number
    readonly width?: Size
    readonly height?: Size
    readonly minHeight?: Size
    readonly maxHeight?: Size
    readonly maxWidth?: Size
    readonly padding?: number
    readonly paddingTop?: number
    readonly paddingBottom?: number
    readonly paddingLeft?: number
    readonly paddingHorizontal?: number
    readonly paddingVertical?: number
    readonly marginTop?: number
    readonly marginLeft?: number
    readonly marginHorizontal?: number
    readonly marginRight?: number
    readonly marginBottom?: number
    readonly gap?: number
    readonly backgroundColor?: string
    readonly borderRadius?: number
    readonly borderBottomRightRadius?: number
    readonly borderWidth?: number
    readonly borderTopWidth?: number
    readonly borderBottomWidth?: number
    readonly borderLeftWidth?: number
    readonly borderTopLeftRadius?: number
    readonly borderTopRightRadius?: number
    readonly borderColor?: string
    readonly overflow?: 'hidden' | 'visible'
    readonly justifyContent?: 'center' | 'flex-start' | 'flex-end' | 'space-between'
    readonly alignItems?: 'center' | 'flex-start' | 'flex-end' | 'stretch'
    readonly alignSelf?: 'center' | 'flex-start' | 'flex-end' | 'stretch'
    readonly position?: 'absolute' | 'relative'
    readonly top?: Size
    readonly left?: Size
    readonly right?: Size
    readonly bottom?: Size
    readonly opacity?: number
    readonly aspectRatio?: number
    readonly outlineWidth?: number
  }
  export interface TextStyle extends ViewStyle {
    readonly color?: string
    readonly fontFamily?: string
    readonly fontSize?: number
    readonly fontStyle?: 'normal' | 'italic'
    readonly fontVariant?: 'tabular-nums'[]
    readonly textDecorationLine?: 'underline' | 'line-through'
    readonly fontWeight?: '400' | '500' | '600' | '700'
    readonly lineHeight?: number
    readonly textAlign?: 'left' | 'center' | 'right'
    readonly textAlignVertical?: 'auto' | 'top' | 'bottom' | 'center'
  }

  export interface NativeSyntheticEvent<TNative> {
    readonly nativeEvent: TNative
  }
  export interface AccessibilityAction {
    readonly name: string
    readonly label?: string
  }
  export interface AccessibilityProps {
    readonly accessible?: boolean
    readonly accessibilityRole?:
      | 'button'
      | 'text'
      | 'header'
      | 'link'
      | 'radio'
      | 'radiogroup'
      | 'checkbox'
    readonly accessibilityLabel?: string
    readonly accessibilityHint?: string
    readonly accessibilityState?: { readonly disabled?: boolean; readonly checked?: boolean }
    readonly accessibilityActions?: readonly AccessibilityAction[]
    readonly onAccessibilityAction?: (
      event: NativeSyntheticEvent<{ readonly actionName: string }>,
    ) => void
    readonly 'aria-live'?: 'polite' | 'assertive' | 'off'
    readonly 'aria-busy'?: boolean
    readonly 'aria-hidden'?: boolean
    readonly 'aria-checked'?: boolean
    readonly 'aria-disabled'?: boolean
    readonly testID?: string
  }
  export type LayoutEvent = NativeSyntheticEvent<{ readonly layout: { readonly width: number } }>
  export interface ViewProps extends AccessibilityProps {
    readonly style?: StyleProp<ViewStyle>
    readonly children?: ReactNode
    readonly pointerEvents?: 'none' | 'auto'
    readonly onLayout?: (event: LayoutEvent) => void
    readonly ref?: Ref<ViewHandle>
  }
  /** The imperative handle of a View ref. */
  export interface ViewHandle {
    readonly measureInWindow: (
      callback: (x: number, y: number, width: number, height: number) => void,
    ) => void
    /** Answers at once. The app asks it in a browser only. */
    readonly getBoundingClientRect: () => { readonly top: number }
  }
  export interface TextProps extends AccessibilityProps {
    readonly style?: StyleProp<TextStyle>
    readonly numberOfLines?: number
    readonly selectable?: boolean
    readonly onPress?: () => void
    /** A browser only: a phone has no keys on a text. */
    readonly onKeyDown?: (event: KeyPressEvent) => void
    readonly children?: ReactNode
  }
  export interface PressableProps extends AccessibilityProps {
    readonly style?:
      | StyleProp<ViewStyle>
      | ((state: { readonly pressed: boolean }) => StyleProp<ViewStyle>)
    readonly children?: ReactNode
    readonly disabled?: boolean
    readonly focusable?: boolean
    readonly hitSlop?: number
    readonly onPress?: () => void
    readonly onLongPress?: () => void
  }
  export interface ActivityIndicatorProps {
    readonly size?: 'small' | 'large'
    readonly color?: string
  }
  export interface ScrollViewHandle {
    readonly scrollToEnd: (options?: { readonly animated?: boolean }) => void
    readonly scrollTo: (to: { readonly y: number; readonly animated?: boolean }) => void
  }
  export type ScrollEvent = NativeSyntheticEvent<{
    readonly contentOffset: { readonly y: number }
    readonly contentSize: { readonly height: number }
    readonly layoutMeasurement: { readonly height: number }
  }>
  export interface ScrollViewProps {
    readonly ref?: Ref<ScrollViewHandle>
    readonly style?: StyleProp<ViewStyle>
    readonly contentContainerStyle?: StyleProp<ViewStyle>
    readonly horizontal?: boolean
    readonly keyboardShouldPersistTaps?: 'always' | 'never' | 'handled'
    readonly keyboardDismissMode?: 'none' | 'on-drag' | 'interactive'
    readonly scrollEventThrottle?: number
    /** Phones only: the web has no such thing. It holds to a direct child of the content, from this index on. */
    readonly maintainVisibleContentPosition?: { readonly minIndexForVisible: number }
    readonly onScroll?: (event: ScrollEvent) => void
    readonly onContentSizeChange?: () => void
    readonly onLayout?: () => void
    readonly children?: ReactNode
    readonly testID?: string
  }
  export interface TextInputHandle {
    readonly focus: () => void
  }
  /** `shiftKey` and `isComposing` exist in a browser only. */
  export interface KeyPressEvent {
    readonly nativeEvent: {
      readonly key: string
      readonly shiftKey?: boolean
      readonly isComposing?: boolean
      readonly keyCode?: number
    }
    readonly preventDefault: () => void
  }
  export interface TextInputProps extends AccessibilityProps {
    readonly ref?: Ref<TextInputHandle>
    readonly style?: StyleProp<TextStyle>
    readonly value?: string
    readonly onChangeText?: (text: string) => void
    readonly onKeyPress?: (event: KeyPressEvent) => void
    readonly onFocus?: () => void
    readonly onBlur?: () => void
    readonly placeholder?: string
    readonly placeholderTextColor?: string
    readonly multiline?: boolean
    readonly rows?: number
    /** Drawn as dots, kept out of the keyboard's memory and of a picture of the screen. */
    readonly secureTextEntry?: boolean
    readonly editable?: boolean
    readonly autoCapitalize?: 'none'
    readonly autoCorrect?: boolean
    readonly spellCheck?: boolean
    readonly autoComplete?: 'off'
    /** iOS: what the field is not, so nothing is offered for it. */
    readonly textContentType?: 'none'
  }

  export const View: ComponentType<ViewProps>
  export const ActivityIndicator: ComponentType<ActivityIndicatorProps>
  export const Text: ComponentType<TextProps>
  export const ScrollView: ComponentType<ScrollViewProps>
  export const Pressable: ComponentType<PressableProps>
  export const TextInput: ComponentType<TextInputProps>
  export const StyleSheet: {
    readonly create: <T extends Readonly<Record<string, ViewStyle | TextStyle>>>(styles: T) => T
  }
  export const Platform: {
    readonly OS: string
    /** iOS only. */
    readonly isPad?: boolean
    readonly isMacCatalyst?: boolean
  }
  /** The system opens it; rejected when nothing can. */
  export const Linking: { readonly openURL: (url: string) => Promise<unknown> }
  export const AccessibilityInfo: {
    readonly announceForAccessibility: (text: string) => void
  }
  export interface KeyboardEvent {
    /** `screenY`: the top edge of the keyboard. */
    readonly endCoordinates: { readonly height: number; readonly screenY: number }
  }
  export const Keyboard: {
    readonly addListener: (
      type: 'keyboardWillShow' | 'keyboardWillHide' | 'keyboardDidShow' | 'keyboardDidHide',
      listener: (event: KeyboardEvent) => void,
    ) => { readonly remove: () => void }
  }
  export function useWindowDimensions(): {
    readonly width: number
    readonly height: number
    /** How much larger the person has the letters. */
    readonly fontScale: number
  }
}

declare module 'expo-image' {
  import type { ComponentType } from 'react'
  import type { StyleProp, ViewStyle } from 'react-native'
  export interface ImageProps {
    readonly source: { readonly uri: string }
    readonly style?: StyleProp<ViewStyle>
    readonly contentFit?: 'cover' | 'contain'
    readonly cachePolicy?: 'memory' | 'none'
    readonly recyclingKey?: string
    readonly accessibilityIgnoresInvertColors?: boolean
    /** One colour for a picture that is only a shape. */
    readonly tintColor?: string
    /** The picture could not be loaded. */
    readonly onError?: () => void
  }
  export const Image: ComponentType<ImageProps>
}

declare module 'expo-linear-gradient' {
  import type { ComponentType } from 'react'
  import type { StyleProp, ViewStyle } from 'react-native'
  export interface LinearGradientProps {
    /** Top to bottom. */
    readonly colors: readonly [string, string, ...string[]]
    readonly style?: StyleProp<ViewStyle>
  }
  export const LinearGradient: ComponentType<LinearGradientProps>
}

declare module 'react-native-safe-area-context' {
  export function useSafeAreaInsets(): {
    readonly top: number
    readonly bottom: number
    readonly left: number
    readonly right: number
  }
}

/**
 * The browser's own, there when the app runs on the web. Declared alone: the package has no DOM types, which would
 * change what the hub's own code of this addon is checked against.
 */
declare function matchMedia(query: string): { readonly matches: boolean }
