import { act } from '@testing-library/react'

/** Set the window size the selector's presentation rule reads, and tell listeners. */
export function setWindowSize(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
  act(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

export const DESKTOP: { readonly width: number; readonly height: number } = {
  width: 1440,
  height: 900,
}
export const PHONE: { readonly width: number; readonly height: number } = {
  width: 390,
  height: 844,
}
export const PHONE_LANDSCAPE: { readonly width: number; readonly height: number } = {
  width: 844,
  height: 390,
}

export const CAMERAS: readonly { value: string; label: string }[] = [
  { value: 'c1', label: 'Front door' },
  { value: 'c2', label: 'Garden' },
  { value: 'c3', label: 'Garage' },
]

export const MANY: readonly { value: string; label: string }[] = Array.from(
  { length: 12 },
  (_, i) => ({
    value: `o${String(i)}`,
    label: `Option ${String(i)}`,
  }),
)
