/**
 * The slice of the host's shared `react-native` module the Net tools app uses. The host provides
 * the real module at runtime (`HOST_API = 5`); these declarations only type the calls. Adding a prop
 * here is the review point for "does the host module really take it".
 */
declare module 'react-native' {
  import type {
    ComponentType,
    ForwardRefExoticComponent,
    ReactNode,
    Ref,
    RefAttributes,
  } from 'react'

  export type StyleProp<T> = T | readonly StyleProp<T>[] | null | undefined | false
  type Size = number | string

  export interface ViewStyle {
    readonly flex?: number
    readonly display?: 'flex' | 'none'
    readonly flexDirection?: 'row' | 'column'
    readonly flexWrap?: 'wrap' | 'nowrap'
    readonly flexShrink?: number
    readonly flexGrow?: number
    readonly width?: Size
    readonly height?: Size
    readonly minWidth?: Size
    readonly maxWidth?: Size
    readonly aspectRatio?: number
    readonly padding?: number
    readonly paddingTop?: number
    readonly paddingBottom?: number
    readonly paddingLeft?: number
    readonly paddingRight?: number
    readonly paddingHorizontal?: number
    readonly paddingVertical?: number
    readonly margin?: number
    readonly marginTop?: number
    readonly marginRight?: number
    readonly marginBottom?: number
    readonly marginLeft?: number
    readonly marginHorizontal?: number
    readonly marginVertical?: number
    readonly minHeight?: Size
    readonly gap?: number
    readonly backgroundColor?: string
    readonly borderRadius?: number
    readonly borderTopLeftRadius?: number
    readonly borderTopRightRadius?: number
    readonly borderWidth?: number
    readonly borderBottomWidth?: number
    readonly borderLeftWidth?: number
    readonly borderRightWidth?: number
    readonly borderStyle?: 'solid' | 'dashed' | 'dotted'
    readonly maxHeight?: Size
    readonly zIndex?: number
    readonly textAlignVertical?: 'auto' | 'top' | 'bottom' | 'center'
    readonly borderTopWidth?: number
    readonly borderTopColor?: string
    readonly borderColor?: string
    readonly borderBottomColor?: string
    readonly overflow?: 'hidden' | 'visible'
    readonly justifyContent?: 'center' | 'flex-start' | 'flex-end' | 'space-between'
    readonly alignItems?: 'center' | 'flex-start' | 'flex-end' | 'stretch' | 'baseline'
    readonly alignSelf?: 'center' | 'flex-start' | 'flex-end' | 'stretch'
    readonly position?: 'absolute' | 'relative'
    readonly top?: Size
    readonly left?: Size
    readonly right?: Size
    readonly bottom?: Size
    readonly opacity?: number
  }
  export interface TextStyle extends ViewStyle {
    readonly color?: string
    readonly fontSize?: number
    readonly fontWeight?: 'normal' | 'bold' | '400' | '500' | '600' | '700'
    readonly lineHeight?: number
    readonly textAlign?: 'left' | 'center' | 'right'
    readonly textDecorationLine?: 'none' | 'underline' | 'line-through'
    readonly fontStyle?: 'normal' | 'italic'
    readonly fontFamily?: string
    readonly textTransform?: 'uppercase' | 'lowercase' | 'none'
    readonly letterSpacing?: number
    readonly fontVariant?: readonly 'tabular-nums'[]
  }
  export type ImageStyle = ViewStyle

  export interface LayoutChangeEvent {
    readonly nativeEvent: {
      readonly layout: {
        readonly x: number
        readonly y: number
        readonly width: number
        readonly height: number
      }
    }
  }
  export interface GestureResponderEvent {
    readonly nativeEvent: {
      readonly locationX: number
      readonly locationY: number
    }
  }
  export interface PanResponderGestureState {
    readonly dx: number
    readonly dy: number
  }
  export interface GestureResponderHandlers {
    readonly onStartShouldSetResponder?: (e: GestureResponderEvent) => boolean
    readonly onMoveShouldSetResponder?: (e: GestureResponderEvent) => boolean
    readonly onStartShouldSetResponderCapture?: (e: GestureResponderEvent) => boolean
    readonly onMoveShouldSetResponderCapture?: (e: GestureResponderEvent) => boolean
    readonly onResponderGrant?: (e: GestureResponderEvent) => void
    readonly onResponderMove?: (e: GestureResponderEvent) => void
    readonly onResponderRelease?: (e: GestureResponderEvent) => void
    readonly onResponderTerminate?: (e: GestureResponderEvent) => void
    readonly onResponderTerminationRequest?: (e: GestureResponderEvent) => boolean
  }

  export interface AccessibilityProps {
    readonly accessible?: boolean
    readonly accessibilityRole?:
      | 'button'
      | 'header'
      | 'tab'
      | 'adjustable'
      | 'image'
      | 'checkbox'
      | 'radio'
      | 'radiogroup'
      | 'switch'
      | 'search'
      | 'text'
      | 'link'
      | 'alert'
    readonly accessibilityLabel?: string
    readonly accessibilityHint?: string
    readonly accessibilityState?: {
      readonly selected?: boolean
      readonly disabled?: boolean
      readonly expanded?: boolean
      readonly checked?: boolean
    }
    readonly testID?: string
  }
  export interface ViewProps extends AccessibilityProps, GestureResponderHandlers {
    readonly style?: StyleProp<ViewStyle>
    readonly children?: ReactNode
    readonly pointerEvents?: 'none' | 'box-none' | 'box-only' | 'auto'
    readonly onLayout?: (e: LayoutChangeEvent) => void
    readonly onTouchStart?: () => void
    readonly ref?: Ref<ViewHandle>
  }
  /** The imperative handle of a View ref. */
  export interface ViewHandle {
    readonly measureInWindow: (
      callback: (x: number, y: number, width: number, height: number) => void,
    ) => void
  }
  export interface TextProps extends AccessibilityProps {
    readonly style?: StyleProp<TextStyle>
    readonly numberOfLines?: number
    readonly selectable?: boolean
    readonly children?: ReactNode
  }
  export interface PressableProps extends AccessibilityProps {
    readonly style?: StyleProp<ViewStyle>
    readonly children?: ReactNode
    readonly disabled?: boolean
    readonly hitSlop?:
      | number
      | {
          readonly top: number
          readonly bottom: number
          readonly left: number
          readonly right: number
        }
    readonly onPress?: (e: GestureResponderEvent) => void
    readonly onLongPress?: () => void
    readonly onLayout?: (e: LayoutChangeEvent) => void
  }
  export interface ScrollViewProps {
    readonly style?: StyleProp<ViewStyle>
    readonly contentContainerStyle?: StyleProp<ViewStyle>
    readonly horizontal?: boolean
    readonly keyboardShouldPersistTaps?: 'always' | 'never' | 'handled'
    readonly nestedScrollEnabled?: boolean
    readonly showsHorizontalScrollIndicator?: boolean
    readonly children?: ReactNode
  }
  /** The imperative handle of a ScrollView ref. */
  export interface ScrollViewHandle {
    readonly scrollTo: (options: {
      readonly x?: number
      readonly y?: number
      readonly animated?: boolean
    }) => void
  }
  export interface NativeSyntheticEvent<TNative> {
    readonly nativeEvent: TNative
  }
  export type TextInputSelectionChangeEvent = NativeSyntheticEvent<{
    readonly selection: { readonly start: number; readonly end: number }
  }>
  export interface TextInputProps extends AccessibilityProps {
    readonly style?: StyleProp<TextStyle>
    readonly value?: string
    readonly onChangeText?: (text: string) => void
    readonly placeholder?: string
    readonly placeholderTextColor?: string
    readonly autoFocus?: boolean
    readonly autoCorrect?: boolean
    readonly returnKeyType?: 'search' | 'done' | 'next' | 'go' | 'send'
    readonly secureTextEntry?: boolean
    readonly autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters'
    readonly editable?: boolean
    readonly keyboardType?: 'default' | 'number-pad' | 'decimal-pad' | 'numbers-and-punctuation'
    readonly multiline?: boolean
    readonly maxLength?: number
    readonly blurOnSubmit?: boolean
    readonly defaultValue?: string
    readonly spellCheck?: boolean
    readonly smartInsertDelete?: boolean
    readonly onEndEditing?: (event: NativeSyntheticEvent<{ readonly text: string }>) => void
    readonly onSelectionChange?: (event: TextInputSelectionChangeEvent) => void
    readonly selection?: { readonly start: number; readonly end: number }
    readonly numberOfLines?: number
    readonly onSubmitEditing?: () => void
    readonly onBlur?: () => void
    readonly onFocus?: () => void
  }
  export interface FlatListProps<TItem> {
    readonly data: readonly TItem[]
    readonly numColumns?: number
    readonly keyExtractor: (item: TItem) => string
    readonly renderItem: (info: { readonly item: TItem }) => ReactNode
    readonly contentContainerStyle?: StyleProp<ViewStyle>
    readonly columnWrapperStyle?: StyleProp<ViewStyle>
    readonly ItemSeparatorComponent?: ComponentType
    readonly testID?: string
    readonly getItemLayout?: (
      data: ArrayLike<TItem> | null | undefined,
      index: number,
    ) => {
      readonly length: number
      readonly offset: number
      readonly index: number
    }
    readonly initialNumToRender?: number
    readonly maxToRenderPerBatch?: number
    readonly windowSize?: number
    readonly keyboardShouldPersistTaps?: 'always' | 'never' | 'handled'
    readonly keyboardDismissMode?: 'none' | 'on-drag' | 'interactive'
    readonly ListEmptyComponent?: ReactNode
    readonly style?: StyleProp<ViewStyle>
  }
  export interface ActivityIndicatorProps {
    readonly size?: 'small' | 'large'
    readonly color?: string
  }

  export const View: ComponentType<ViewProps>
  export const Text: ComponentType<TextProps>
  export const Pressable: ComponentType<PressableProps>
  export interface SwitchProps extends AccessibilityProps {
    readonly value: boolean
    readonly disabled?: boolean
    readonly onValueChange?: (value: boolean) => void
    readonly trackColor?: { readonly true?: string; readonly false?: string }
  }
  export const Switch: ComponentType<SwitchProps>
  export const ScrollView: ForwardRefExoticComponent<
    ScrollViewProps & RefAttributes<ScrollViewHandle>
  >
  export const TextInput: ComponentType<TextInputProps>
  export const ActivityIndicator: ComponentType<ActivityIndicatorProps>
  export function FlatList<TItem>(props: FlatListProps<TItem>): ReactNode

  export const StyleSheet: {
    readonly hairlineWidth: number
    readonly absoluteFill: ViewStyle
    readonly create: <T extends Readonly<Record<string, ViewStyle | TextStyle>>>(styles: T) => T
  }
  export const Platform: { readonly OS: string }
  export const AppState: {
    readonly addEventListener: (
      type: 'change',
      listener: (state: string) => void,
    ) => { readonly remove: () => void }
  }
  export interface KeyboardEvent {
    readonly endCoordinates: { readonly height: number }
  }
  export const Keyboard: {
    /** The keyboard's frame while it is up, `undefined` when hidden; absent in an older host. */
    readonly metrics?: () => { readonly height: number } | undefined
    readonly addListener: (
      type: 'keyboardWillShow' | 'keyboardWillHide' | 'keyboardDidShow' | 'keyboardDidHide',
      listener: (event: KeyboardEvent) => void,
    ) => { readonly remove: () => void }
  }
  export function useWindowDimensions(): {
    readonly width: number
    readonly height: number
  }

  export interface PanResponderHandle {
    readonly panHandlers: GestureResponderHandlers
  }
  export interface PanResponderConfig {
    readonly onStartShouldSetPanResponder?: () => boolean
    readonly onPanResponderTerminationRequest?: () => boolean
    readonly onPanResponderGrant?: (e: GestureResponderEvent, g: PanResponderGestureState) => void
    readonly onPanResponderMove?: (e: GestureResponderEvent, g: PanResponderGestureState) => void
    readonly onPanResponderRelease?: (e: GestureResponderEvent, g: PanResponderGestureState) => void
  }
  export const PanResponder: {
    readonly create: (config: PanResponderConfig) => PanResponderHandle
  }
}

declare module 'text-asset:*' {
  /** The file's text, read at build time by `scripts/build-rn-plugin.ts`. */
  const source: string
  export default source
}

/** The host's `react-native-webview` (host API 5, native only): the terminal's xterm runs in it. */
declare module 'react-native-webview' {
  import type { ComponentType, RefAttributes } from 'react'
  import type { StyleProp, ViewStyle } from 'react-native'

  export interface WebViewMessageEvent {
    readonly nativeEvent: { readonly data: string }
  }
  export interface WebViewHandle {
    readonly postMessage: (message: string) => void
  }
  export interface WebViewProps {
    readonly source: { readonly html: string }
    readonly style?: StyleProp<ViewStyle>
    readonly originWhitelist?: readonly string[]
    readonly javaScriptEnabled?: boolean
    readonly onMessage?: (event: WebViewMessageEvent) => void
    readonly keyboardDisplayRequiresUserAction?: boolean
    readonly hideKeyboardAccessoryView?: boolean
    readonly scrollEnabled?: boolean
    readonly bounces?: boolean
    readonly overScrollMode?: 'never' | 'content' | 'always'
    readonly testID?: string
  }
  export const WebView: ComponentType<WebViewProps & RefAttributes<WebViewHandle>>
}

declare module '@react-native-async-storage/async-storage' {
  interface AsyncStorageStatic {
    readonly getItem: (key: string) => Promise<string | null>
    readonly setItem: (key: string, value: string) => Promise<void>
  }
  const AsyncStorage: AsyncStorageStatic
  export default AsyncStorage
}

declare module 'react-native-safe-area-context' {
  export function useSafeAreaInsets(): {
    readonly top: number
    readonly bottom: number
    readonly left: number
    readonly right: number
  }
}
