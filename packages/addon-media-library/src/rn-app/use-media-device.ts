/**
 * use-media-device — what kind of device this window is on. A computer is the web build in a wide
 * window driven by a mouse; a tablet's browser is as wide and is driven by a finger, so the width
 * alone does not tell them apart.
 */
import { Platform, useWindowDimensions } from 'react-native'
import { isComputer } from './media-playability.js'

const FINE_POINTER = '(hover: hover) and (pointer: fine)'

/**
 * Whether a mouse drives this browser. A browser that cannot be asked is taken for a computer's:
 * nothing says it is touched.
 */
export function finePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return window.matchMedia(FINE_POINTER).matches
}

export interface MediaDevice {
  readonly computer: boolean
  readonly finePointer: boolean
}

export function useMediaDevice(): MediaDevice {
  const { width } = useWindowDimensions()
  const fine = Platform.OS === 'web' ? finePointer() : false
  return { computer: isComputer(Platform.OS, width, fine), finePointer: fine }
}
