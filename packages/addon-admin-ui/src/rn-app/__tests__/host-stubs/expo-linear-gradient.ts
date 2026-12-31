/** Stands for the host's `expo-linear-gradient` in the specs. */
import { createElement, type ReactElement } from 'react'

export const LinearGradient = ({ colors }: { colors?: readonly string[] }): ReactElement =>
  createElement('div', { 'data-gradient': JSON.stringify(colors) })
