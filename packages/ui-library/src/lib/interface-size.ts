/**
 * The signed-in user's "Interface size" (account preference, namespace
 * `admin.interface`): Compact, Default or Large. It scales the root font size,
 * and with it everything set in rem — the type scale, and the spacing that
 * follows it (`html { font-size: calc(clamp(…) * var(--interface-scale)) }`
 * in the admin-ui stylesheet).
 */
export const INTERFACE_PREFERENCES_NAMESPACE = 'admin.interface'

export const INTERFACE_SIZES = ['compact', 'default', 'large'] as const
export type InterfaceSize = (typeof INTERFACE_SIZES)[number]

export const DEFAULT_INTERFACE_SIZE: InterfaceSize = 'default'

/** Multiplier on the root font size. Default is exactly 1: nobody who never opens the page sees a change. */
export const INTERFACE_SCALE: Readonly<Record<InterfaceSize, number>> = {
  compact: 0.9375,
  default: 1,
  large: 1.125,
}

/** The CSS custom property the admin-ui stylesheet multiplies the root size by. */
export const INTERFACE_SCALE_PROPERTY = '--interface-scale'

export interface ParsedInterfaceSize {
  readonly value: InterfaceSize
  /** False when the stored row holds a field this client cannot read. */
  readonly parsed: boolean
}

export function isInterfaceSize(value: unknown): value is InterfaceSize {
  return INTERFACE_SIZES.some((candidate) => candidate === value)
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A missing row or field is the default; a field of the wrong shape is unreadable. */
export function readInterfaceSize(raw: unknown): ParsedInterfaceSize {
  if (raw === undefined || raw === null) return { value: DEFAULT_INTERFACE_SIZE, parsed: true }
  if (!isRecord(raw)) return { value: DEFAULT_INTERFACE_SIZE, parsed: false }
  const size = raw['size']
  if (size === undefined) return { value: DEFAULT_INTERFACE_SIZE, parsed: true }
  return isInterfaceSize(size)
    ? { value: size, parsed: true }
    : { value: DEFAULT_INTERFACE_SIZE, parsed: false }
}
