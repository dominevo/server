/**
 * The slice of the host's shared React Native modules a plugin of this addon uses. The host
 * provides the real modules at runtime (`HOST_API = 1`); these declarations only type the calls.
 */
declare module 'react-native' {
  import type { ComponentType, ReactNode } from 'react'

  export interface ViewStyle {
    readonly flex?: number
    readonly flexDirection?: 'row' | 'column'
    readonly flexWrap?: 'wrap' | 'nowrap'
    readonly width?: number | string
    readonly height?: number | string
    readonly aspectRatio?: number
    readonly padding?: number
    readonly margin?: number
    readonly backgroundColor?: string
    readonly borderRadius?: number
    readonly overflow?: 'hidden' | 'visible'
    readonly justifyContent?: 'center' | 'flex-start' | 'flex-end' | 'space-between'
    readonly alignItems?: 'center' | 'flex-start' | 'flex-end' | 'stretch'
  }
  export interface TextStyle extends ViewStyle {
    readonly color?: string
    readonly fontSize?: number
    readonly fontWeight?: 'normal' | 'bold' | '600'
  }
  export interface ViewProps {
    readonly style?: ViewStyle
    readonly children?: ReactNode
  }
  export interface TextProps {
    readonly style?: TextStyle
    readonly numberOfLines?: number
    readonly children?: ReactNode
  }
  export interface PressableProps {
    readonly style?: ViewStyle
    readonly onPress?: () => void
    readonly children?: ReactNode
  }
  export interface FlatListProps<TItem> {
    readonly data: readonly TItem[]
    readonly numColumns?: number
    readonly keyExtractor: (item: TItem) => string
    readonly renderItem: (info: { readonly item: TItem }) => ReactNode
    readonly contentContainerStyle?: ViewStyle
  }
  export const View: ComponentType<ViewProps>
  export const Text: ComponentType<TextProps>
  export const Pressable: ComponentType<PressableProps>
  export function FlatList<TItem>(props: FlatListProps<TItem>): ReactNode
}

declare module 'expo-image' {
  import type { ComponentType } from 'react'
  export interface ImageSource {
    readonly uri: string
    readonly headers?: Readonly<Record<string, string>> | undefined
  }
  export interface ImageProps {
    readonly source: ImageSource
    readonly style?: {
      readonly width?: number | string
      readonly height?: number | string
      readonly aspectRatio?: number
      readonly borderRadius?: number
    }
    readonly contentFit?: 'cover' | 'contain'
  }
  export const Image: ComponentType<ImageProps>
}

declare module 'react-native-video' {
  import type { ComponentType } from 'react'
  export interface VideoSource {
    readonly uri: string
    readonly headers?: Readonly<Record<string, string>> | undefined
  }
  export interface VideoProps {
    readonly source: VideoSource
    readonly style?: {
      readonly flex?: number
      readonly width?: number | string
      readonly height?: number | string
      readonly backgroundColor?: string
    }
    readonly controls?: boolean
    readonly resizeMode?: 'contain' | 'cover'
    readonly paused?: boolean
    readonly onError?: () => void
  }
  const Video: ComponentType<VideoProps>
  export default Video
}
