/** The `react-native` names `index.d.ts` imports, enough for the package's own typecheck (react-native is only an optional peer, not installed here). Not published. */
export type StyleProp<T> = T | readonly StyleProp<T>[] | null | undefined | false
export interface ViewStyle {
  readonly [key: string]: unknown
}
export interface LayoutChangeEvent {
  readonly nativeEvent: { readonly layout: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } }
}
export interface ViewProps {
  readonly style?: StyleProp<ViewStyle>
  readonly [key: string]: unknown
}
export interface ScrollViewProps {
  readonly contentContainerStyle?: StyleProp<ViewStyle>
  readonly [key: string]: unknown
}
export interface TextStyle {
  readonly fontVariant?: unknown
  readonly [key: string]: unknown
}
