/**
 * The slice of the host's `react-native` the Intercom app uses beyond what the Calendar declares (the two ambient
 * declarations merge): a press that reports the finger going DOWN and UP, an absolutely placed overlay and a spinner.
 * The host provides the real module at runtime (`HOST_API = 25`); these declarations only type the calls.
 */
declare module 'react-native' {
  import type { ComponentType } from 'react'

  export interface ViewStyle {
    readonly minHeight?: number
    readonly opacity?: number
    readonly position?: 'absolute' | 'relative'
    readonly top?: number
    readonly left?: number
    readonly right?: number
    readonly bottom?: number
  }
  export interface ViewProps {
    readonly pointerEvents?: 'auto' | 'none' | 'box-none' | 'box-only'
  }
  export interface PressableProps {
    readonly disabled?: boolean
    readonly onPressIn?: () => void
    readonly onPressOut?: () => void
  }
  export interface ActivityIndicatorProps {
    readonly color?: string
  }
  export const ActivityIndicator: ComponentType<ActivityIndicatorProps>
}
