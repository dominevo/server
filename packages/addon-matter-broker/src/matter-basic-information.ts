/**
 * BasicInformation (endpoint 0) → the device metadata every provider fills with the same
 * conventional keys (`manufacturer`, `model`, `serialNumber`, `firmware`, `hardware`).
 * Pure: reads the node's reported attributes, never the device.
 */

/** BasicInformation attribute ids (Matter spec numbering). */
export const BasicInformationAttribute = {
  VendorName: 0x0001,
  ProductName: 0x0003,
  HardwareVersion: 0x0007,
  HardwareVersionString: 0x0008,
  SoftwareVersion: 0x0009,
  SoftwareVersionString: 0x000a,
  SerialNumber: 0x000f,
} as const

/** Reads one BasicInformation attribute of the node's root endpoint. */
export type BasicInformationReader = (attributeId: number) => unknown

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/** A version as the vendor's string when it sent one, else the numeric version. */
function version(read: BasicInformationReader, string: number, numeric: number): string | null {
  const named = text(read(string))
  if (named !== null) return named
  const n = read(numeric)
  return typeof n === 'number' && Number.isFinite(n) ? String(n) : null
}

/** The metadata patch: only what the node reported, so an unread fact never overwrites a stored one. */
export function basicInformationMetadata(read: BasicInformationReader): Record<string, string> {
  const facts: ReadonlyArray<readonly [string, string | null]> = [
    ['manufacturer', text(read(BasicInformationAttribute.VendorName))],
    ['model', text(read(BasicInformationAttribute.ProductName))],
    ['serialNumber', text(read(BasicInformationAttribute.SerialNumber))],
    [
      'firmware',
      version(
        read,
        BasicInformationAttribute.SoftwareVersionString,
        BasicInformationAttribute.SoftwareVersion,
      ),
    ],
    [
      'hardware',
      version(
        read,
        BasicInformationAttribute.HardwareVersionString,
        BasicInformationAttribute.HardwareVersion,
      ),
    ],
  ]
  const patch: Record<string, string> = {}
  for (const [key, value] of facts) if (value !== null) patch[key] = value
  return patch
}
