/**
 * A person's reach of their OWN phone (D1338). No grant item names a phone, so on the methods a
 * phone's app and its extensions call about themselves, proven ownership stands for the grant.
 */
import { METHOD_ACCESS_MAP } from '@dominevo/types'
import { type DeviceScopeLookup, referencedDeviceIds } from './scope-access.js'

/** The capabilities whose methods are about the caller's own phone. */
const OWN_PHONE_CAPS: ReadonlySet<string> = new Set(['personal-device-self', 'personal-device-app'])

/**
 * The household walkie-talkie is about the other phones as much as the own one, so it stays with
 * the grant rules.
 */
export const WALKIE_METHODS: ReadonlySet<string> = new Set([
  'personalDeviceSelf.walkieTargets',
  'personalDeviceSelf.walkieStart',
  'personalDeviceSelf.walkieRelease',
  'personalDeviceSelf.setWalkieDnd',
])

/**
 * Input fields of those methods that name another device, mostly a camera. The generated device
 * selectors do not carry them, and owning the phone says nothing about them.
 */
export const OTHER_DEVICE_FIELDS: readonly (readonly string[])[] = [
  ['cameraId'],
  ['cameraDeviceId'],
  ['notification', 'deviceId'],
]

/** A call proven to be about the caller's own phone. */
export interface OwnPhoneReach {
  /** The other devices the input names: each one still needs its grant. */
  readonly otherDevices: readonly number[]
}

function valueAt(input: unknown, field: readonly string[]): unknown {
  return field.reduce<unknown>(
    (node, key) => (node !== null && typeof node === 'object' ? Reflect.get(node, key) : undefined),
    input,
  )
}

/** `0` is how the notification centre says "no device": it names nothing. */
function otherDevicesOf(input: unknown): readonly number[] {
  return OTHER_DEVICE_FIELDS.map((field) => valueAt(input, field)).filter(
    (value): value is number => typeof value === 'number' && value > 0,
  )
}

/**
 * Non-null only for a method of {@link OWN_PHONE_CAPS}, walkie-talkie aside, that names at least one device, every one
 * of which the ownership mirror gives to `subjectId`. A missing subject or lookup, an unknown
 * owner and a device without an owner all answer null: today's grant rules then decide.
 */
export function ownPhoneReachOf(
  subjectId: string,
  path: string,
  input: unknown,
  lookup: DeviceScopeLookup | undefined,
): OwnPhoneReach | null {
  const capName = METHOD_ACCESS_MAP[path]?.capName
  if (capName === undefined || !OWN_PHONE_CAPS.has(capName)) return null
  if (WALKIE_METHODS.has(path)) return null
  const getOwner = lookup?.getOwner
  if (getOwner === undefined || !subjectId) return null
  const named = referencedDeviceIds(path, input)
  if (named.length === 0 || !named.every((id) => getOwner(id) === subjectId)) return null
  return { otherDevices: otherDevicesOf(input) }
}
