/** Stands for the host's `react-native-svg` in the specs. */
import { createElement, type ReactElement, type ReactNode } from 'react'

export const Svg = ({ children }: { children?: ReactNode }): ReactElement =>
  createElement('svg', null, children)
export const Path = ({ d, stroke }: { d: string; stroke: string }): ReactElement =>
  createElement('path', { d, stroke })
