/**
 * The slice of the host's shared React Native modules the media plugin uses. The host provides the
 * real modules at runtime (`HOST_API = 4`); these declarations only type the calls. Everything the
 * plugin does not call is left out on purpose: adding a prop here is the review point for "does the
 * host module really take it".
 */
declare module 'react-native' {
  import type { ComponentType, ForwardRefExoticComponent, ReactNode, RefAttributes } from 'react'

  export type StyleProp<T> = T | readonly StyleProp<T>[] | null | undefined | false
  type Size = number | string

  export interface ViewStyle {
    readonly display?: 'none' | 'flex'
    readonly flex?: number
    readonly flexDirection?: 'row' | 'column'
    readonly flexWrap?: 'wrap' | 'nowrap'
    readonly flexShrink?: number
    readonly flexGrow?: number
    readonly width?: Size
    readonly height?: Size
    readonly minWidth?: Size
    readonly maxWidth?: Size
    readonly minHeight?: Size
    readonly maxHeight?: Size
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
    readonly marginHorizontal?: number
    readonly marginBottom?: number
    readonly marginRight?: number
    readonly gap?: number
    readonly backgroundColor?: string
    readonly borderRadius?: number
    readonly borderTopLeftRadius?: number
    readonly borderTopRightRadius?: number
    readonly borderWidth?: number
    readonly borderStyle?: 'solid' | 'dashed' | 'dotted'
    readonly borderBottomWidth?: number
    readonly borderTopWidth?: number
    readonly borderTopColor?: string
    readonly borderColor?: string
    readonly borderBottomColor?: string
    readonly borderRightWidth?: number
    readonly borderRightColor?: string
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
    readonly transform?: readonly (
      | { readonly translateX: number }
      | { readonly translateY: number }
    )[]
  }
  export interface TextStyle extends ViewStyle {
    readonly color?: string
    readonly fontSize?: number
    readonly fontWeight?: 'normal' | 'bold' | '500' | '600' | '700' | '800'
    readonly fontStyle?: 'normal' | 'italic'
    readonly textDecorationLine?: 'none' | 'underline'
    readonly textShadowColor?: string
    readonly textShadowOffset?: { readonly width: number; readonly height: number }
    readonly textShadowRadius?: number
    readonly lineHeight?: number
    readonly textAlign?: 'left' | 'center' | 'right'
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
      readonly pageY: number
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
      | 'link'
    readonly accessibilityLabel?: string
    readonly accessibilityState?: {
      readonly selected?: boolean
      readonly disabled?: boolean
      readonly expanded?: boolean
      readonly checked?: boolean
      readonly busy?: boolean
    }
    /** A change of its text is said by the screen reader. */
    readonly accessibilityLiveRegion?: 'none' | 'polite'
    /** Actions a screen reader offers under the element, by name. */
    readonly accessibilityActions?: readonly {
      readonly name: string
      readonly label?: string
    }[]
    readonly onAccessibilityAction?: (e: {
      readonly nativeEvent: { readonly actionName: string }
    }) => void
    readonly testID?: string
  }
  export interface ViewProps extends AccessibilityProps, GestureResponderHandlers {
    readonly style?: StyleProp<ViewStyle>
    readonly children?: ReactNode
    readonly pointerEvents?: 'none' | 'box-none' | 'box-only' | 'auto'
    readonly onLayout?: (e: LayoutChangeEvent) => void
    readonly onTouchStart?: () => void
    readonly onTouchMove?: () => void
  }
  export interface TextProps extends AccessibilityProps {
    readonly style?: StyleProp<TextStyle>
    readonly numberOfLines?: number
    readonly children?: ReactNode
  }
  export interface ActivityIndicatorProps {
    readonly size?: 'small' | 'large'
    readonly color?: string
  }
  export const ActivityIndicator: ComponentType<ActivityIndicatorProps>
  export interface PressableProps extends AccessibilityProps {
    readonly style?: StyleProp<ViewStyle>
    readonly children?: ReactNode
    readonly disabled?: boolean
    readonly hitSlop?: number
    readonly onPress?: (e: GestureResponderEvent) => void
    readonly onPressIn?: () => void
    readonly onPressOut?: () => void
    readonly onLongPress?: () => void
    /** Web only: the secondary click and the keyboard's menu key. Ignored on a phone. */
    readonly onContextMenu?: (e: { readonly preventDefault: () => void }) => void
    readonly onLayout?: (e: LayoutChangeEvent) => void
  }
  export interface ScrollViewProps {
    readonly testID?: string
    readonly onLayout?: (e: LayoutChangeEvent) => void
    readonly style?: StyleProp<ViewStyle>
    readonly contentContainerStyle?: StyleProp<ViewStyle>
    readonly horizontal?: boolean
    readonly showsHorizontalScrollIndicator?: boolean
    readonly onScroll?: (event: {
      readonly nativeEvent: {
        readonly contentOffset: { readonly x: number; readonly y: number }
      }
    }) => void
    readonly scrollEventThrottle?: number
    /** Off while a bar inside the page is dragged: the native scroll would take the finger. */
    readonly scrollEnabled?: boolean
    /** A tap on a button while the keyboard is up presses it, instead of only closing the keyboard. */
    readonly keyboardShouldPersistTaps?: 'always' | 'never' | 'handled'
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
  export interface TextInputProps extends AccessibilityProps {
    readonly style?: StyleProp<TextStyle>
    readonly value?: string
    readonly onChangeText?: (text: string) => void
    readonly placeholder?: string
    readonly placeholderTextColor?: string
    readonly autoFocus?: boolean
    readonly autoCorrect?: boolean
    readonly returnKeyType?: 'search' | 'done'
    readonly maxLength?: number
  }
  export interface FlatListProps<TItem> {
    readonly data: readonly TItem[]
    readonly testID?: string
    readonly style?: StyleProp<ViewStyle>
    readonly numColumns?: number
    readonly keyExtractor: (item: TItem) => string
    readonly renderItem: (info: { readonly item: TItem }) => ReactNode
    readonly contentContainerStyle?: StyleProp<ViewStyle>
    readonly columnWrapperStyle?: StyleProp<ViewStyle>
    readonly ItemSeparatorComponent?: ComponentType
    readonly ListFooterComponent?: ReactNode
    readonly onEndReached?: () => void
    /** How far from the end, in visible lengths, `onEndReached` fires. */
    readonly onEndReachedThreshold?: number
    readonly ListHeaderComponent?: ReactNode
    readonly ListEmptyComponent?: ReactNode
    /** Fixed-size rows: lets the list scroll to an index without measuring. */
    readonly getItemLayout?: (
      data: readonly TItem[] | null | undefined,
      index: number,
    ) => {
      readonly length: number
      readonly offset: number
      readonly index: number
    }
    readonly onScrollToIndexFailed?: (info: {
      readonly index: number
      readonly highestMeasuredFrameIndex: number
      readonly averageItemLength: number
    }) => void
    readonly initialNumToRender?: number
    readonly windowSize?: number
  }
  /** The imperative handle of a FlatList ref. */
  export interface FlatListHandle {
    readonly scrollToIndex: (options: {
      readonly index: number
      readonly animated?: boolean
      readonly viewPosition?: number
    }) => void
    readonly scrollToOffset: (options: {
      readonly offset: number
      readonly animated?: boolean
    }) => void
  }

  /** The imperative handle of a View ref. */
  export interface ViewHandle {
    readonly measure: (
      done: (
        x: number,
        y: number,
        width: number,
        height: number,
        pageX: number,
        pageY: number,
      ) => void,
    ) => void
  }
  export const View: ForwardRefExoticComponent<ViewProps & RefAttributes<ViewHandle>>
  export const Text: ComponentType<TextProps>
  export const Pressable: ComponentType<PressableProps>
  export const ScrollView: ForwardRefExoticComponent<
    ScrollViewProps & RefAttributes<ScrollViewHandle>
  >
  export const TextInput: ComponentType<TextInputProps>
  export const FlatList: <TItem>(
    props: FlatListProps<TItem> & RefAttributes<FlatListHandle>,
  ) => ReactNode

  export const StyleSheet: {
    readonly hairlineWidth: number
    readonly absoluteFill: ViewStyle
    readonly create: <T extends Readonly<Record<string, ViewStyle | TextStyle>>>(styles: T) => T
  }
  export const Platform: { readonly OS: string }
  /** Android's hardware Back: the latest listener is asked first, and `true` keeps the rest out. */
  export const BackHandler: {
    readonly addEventListener: (
      event: 'hardwareBackPress',
      listener: () => boolean,
    ) => { readonly remove: () => void }
  }
  /** Opens a URL in the platform's handler (the browser, or the installed app that claims it). */
  export const Linking: { readonly openURL: (url: string) => Promise<void> }
  export const AppState: {
    readonly currentState: string | null
    readonly addEventListener: (
      type: 'change',
      listener: (state: string) => void,
    ) => { readonly remove: () => void }
  }
  export function useWindowDimensions(): {
    readonly width: number
    readonly height: number
    readonly fontScale: number
  }

  export interface PanResponderHandle {
    readonly panHandlers: GestureResponderHandlers
  }
  export interface PanResponderConfig {
    readonly onStartShouldSetPanResponder?: () => boolean
    readonly onStartShouldSetPanResponderCapture?: () => boolean
    readonly onPanResponderTerminationRequest?: () => boolean
    readonly onPanResponderGrant?: (e: GestureResponderEvent, g: PanResponderGestureState) => void
    readonly onPanResponderMove?: (e: GestureResponderEvent, g: PanResponderGestureState) => void
    readonly onPanResponderRelease?: (e: GestureResponderEvent, g: PanResponderGestureState) => void
    readonly onPanResponderTerminate?: (
      e: GestureResponderEvent,
      g: PanResponderGestureState,
    ) => void
  }
  export const PanResponder: {
    readonly create: (config: PanResponderConfig) => PanResponderHandle
  }
}

declare module 'expo-image' {
  import type { ComponentType } from 'react'
  import type { ImageStyle, StyleProp } from 'react-native'
  export interface ImageSource {
    readonly uri: string
    readonly headers?: Readonly<Record<string, string>> | undefined
  }
  export interface ImageProps {
    readonly source: ImageSource
    readonly style?: StyleProp<ImageStyle>
    readonly contentFit?: 'cover' | 'contain'
    readonly cachePolicy?: 'memory-disk' | 'memory' | 'disk' | 'none'
    readonly transition?: number
    readonly recyclingKey?: string
    readonly accessibilityIgnoresInvertColors?: boolean
    /** The picture could not be loaded. */
    readonly onError?: () => void
  }
  export const Image: ComponentType<ImageProps>
}

declare module 'expo-linear-gradient' {
  import type { ComponentType } from 'react'
  import type { StyleProp, ViewStyle } from 'react-native'
  export interface LinearGradientProps {
    readonly colors: readonly [string, string, ...string[]]
    /** Where each colour stands, 0..1. */
    readonly locations?: readonly [number, number, ...number[]]
    /** Where the gradient runs from and to, as fractions of the box; top to bottom when left out. */
    readonly start?: { readonly x: number; readonly y: number }
    readonly end?: { readonly x: number; readonly y: number }
    readonly style?: StyleProp<ViewStyle>
    readonly pointerEvents?: 'none' | 'box-none' | 'box-only' | 'auto'
  }
  export const LinearGradient: ComponentType<LinearGradientProps>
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

declare module 'react-native-video' {
  import type { ComponentType, RefAttributes } from 'react'
  import type { StyleProp, ViewStyle } from 'react-native'

  export interface VideoSource {
    readonly uri: string
    readonly headers?: Readonly<Record<string, string>> | undefined
    /**
     * Where the picture starts, in ms. Android prepares the file there; an iPhone and a browser open the
     * file and jump once it is ready, so a position before it can be reported first.
     */
    readonly startPosition?: number
    /** Text tracks the player loads beside the file's own. */
    readonly textTracks?: readonly {
      readonly title: string
      readonly language: string
      readonly type: 'text/vtt'
      readonly uri: string
    }[]
  }
  export interface VideoTrack {
    readonly index: number
    readonly title?: string
    readonly language?: string
    readonly selected?: boolean
  }
  export interface OnLoadData {
    readonly duration: number
    readonly audioTracks: readonly VideoTrack[]
    readonly textTracks: readonly VideoTrack[]
  }
  export interface OnProgressData {
    readonly currentTime: number
  }
  export interface OnAudioTracksData {
    readonly audioTracks: readonly VideoTrack[]
  }
  export interface OnTextTracksData {
    readonly textTracks: readonly VideoTrack[]
  }
  export interface VideoRef {
    readonly seek: (seconds: number) => void
    readonly enterPictureInPicture: () => void
  }
  export enum SelectedTrackType {
    SYSTEM = 'system',
    DISABLED = 'disabled',
    TITLE = 'title',
    INDEX = 'index',
  }
  export interface SelectedTrack {
    readonly type: SelectedTrackType
    readonly value?: number | string
  }
  export interface VideoProps {
    readonly source: VideoSource
    readonly style?: StyleProp<ViewStyle>
    readonly controls?: boolean
    readonly resizeMode?: 'contain' | 'cover'
    readonly paused?: boolean
    readonly rate?: number
    /** 0..1, the player's own level (the web build; a phone uses the device volume). */
    readonly volume?: number
    readonly muted?: boolean
    readonly selectedAudioTrack?: SelectedTrack
    readonly selectedTextTrack?: SelectedTrack
    /** How the player's own captions look. Android only. */
    readonly subtitleStyle?: { readonly fontSize?: number } | undefined
    readonly allowsExternalPlayback?: boolean
    readonly enterPictureInPictureOnLeave?: boolean
    readonly progressUpdateInterval?: number
    readonly onLoad?: (data: OnLoadData) => void
    readonly onProgress?: (data: OnProgressData) => void
    readonly onAudioTracks?: (data: OnAudioTracksData) => void
    readonly onTextTracks?: (data: OnTextTracksData) => void
    readonly onEnd?: () => void
    /** The headphones went away and the sound would come out of the speaker. */
    readonly onAudioBecomingNoisy?: () => void
    readonly onPictureInPictureStatusChanged?: (data: { readonly isActive: boolean }) => void
    /** The picture went to another screen (AirPlay), or came back. An iPhone only. */
    readonly onExternalPlaybackChange?: (data: {
      readonly isExternalPlaybackActive: boolean
    }) => void
    /** The picture waits for data (`true`) or has enough to go on. A platform may not report the first load. */
    readonly onBuffer?: (data: { readonly isBuffering: boolean }) => void
    readonly onError?: (error: unknown) => void
  }
  const Video: ComponentType<VideoProps & RefAttributes<VideoRef>>
  export default Video
}

declare module 'react-native-volume-manager' {
  export function getVolume(): Promise<{ readonly volume: number }>
  export function setVolume(level: number, options?: { readonly showUI?: boolean }): Promise<void>
}

/** The app's own module, absent from an older app (`media-device.ts` loads it on demand). */
declare module 'dominevo-media-device' {
  /** The screen brightness, 0..1. */
  export function getBrightness(): Promise<number>
  export function setBrightness(value: number): Promise<void>
  /** Gives the screen back the level it had. */
  export function restoreBrightness(): Promise<void>
  /** An output appeared (`connected`) or went away. */
  export interface OutputChange {
    readonly connected: boolean
    readonly kind: 'wired' | 'bluetooth' | 'other'
  }
  export function addOutputListener(listener: (change: OutputChange) => void): {
    readonly remove: () => void
  }
}

declare module '@react-native-async-storage/async-storage' {
  interface AsyncStorageStatic {
    readonly getItem: (key: string) => Promise<string | null>
    readonly setItem: (key: string, value: string) => Promise<void>
  }
  const AsyncStorage: AsyncStorageStatic
  export default AsyncStorage
}

declare module 'expo-screen-orientation' {
  export function unlockAsync(): Promise<void>
}

declare module '@react-navigation/native' {
  import type { ComponentType, ReactNode, Ref } from 'react'

  export interface NavigationRouteState {
    readonly index: number
    readonly routes: readonly {
      readonly name: string
      readonly params?: object
    }[]
  }
  /** The imperative handle of a container ref: what the Back handler reads. */
  export interface NavigationContainerRefHandle {
    readonly isReady: () => boolean
    readonly canGoBack: () => boolean
    readonly goBack: () => void
    readonly navigate: (name: string, params: object) => void
    readonly dispatch: (action: { readonly type: string }) => void
  }
  export function createNavigationContainerRef(): NavigationContainerRefHandle
  export interface NavigationContainerProps {
    readonly ref?: Ref<NavigationContainerRefHandle>
    readonly initialState?: NavigationRouteState
    readonly children?: ReactNode
  }
  export const NavigationContainer: ComponentType<NavigationContainerProps>
  export function useIsFocused(): boolean
  /** Holds the removal of this screen while `enabled`; the callback gets the action it held. */
  export function usePreventRemove(
    enabled: boolean,
    callback: (event: { readonly data: { readonly action: unknown } }) => void,
  ): void
  /** The navigation object of a screen, typed by the caller's own route map. */
  export function useNavigation<TNavigation>(): TNavigation
}

declare module '@react-navigation/native-stack' {
  import type { ComponentType, ReactNode } from 'react'

  export interface NativeStackScreenOptions {
    readonly headerShown?: boolean
    readonly animation?: 'default' | 'fade' | 'none' | 'slide_from_right'
    /** The iOS back swipe. From iOS 26 it can begin anywhere on the page, not only at its edge. */
    readonly gestureEnabled?: boolean
    readonly contentStyle?: { readonly backgroundColor?: string }
  }
  export interface ScreenComponentProps<TParams> {
    readonly route: { readonly name: string; readonly params: TParams }
  }
  export interface StackNavigatorProps {
    readonly initialRouteName?: string
    readonly screenOptions?: NativeStackScreenOptions
    readonly children?: ReactNode
  }
  export interface StackScreenProps<TParams> {
    readonly name: string
    readonly component: ComponentType<ScreenComponentProps<TParams>>
    readonly initialParams?: TParams
    readonly options?: NativeStackScreenOptions
  }
  export interface NativeStack {
    readonly Navigator: ComponentType<StackNavigatorProps>
    readonly Screen: <TParams>(props: StackScreenProps<TParams>) => ReactNode
  }
  export function createNativeStackNavigator(): NativeStack
}
