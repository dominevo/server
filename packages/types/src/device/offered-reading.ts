/**
 * What a person may have read of a device by naming a field (planning#765). A state can hold things
 * that are nobody's to read, such as the address of a camera with its password, so a field somebody
 * wrote down is read only when the device OFFERS it (`deviceManager.getWireableFields`), and an
 * address never shows its credentials. A field that is not offered answers exactly like one that
 * does not exist. Every reader of a named field goes through here.
 */
import type { ReadingQuantity } from '../units/quantity.js'
import { maskUrlCredentialsDeep } from '../utils/mask-url.js'
import { getByPath, setByPath } from './path-util.js'

/** The fields a device offers, by `offeredKey`, and what each one measures. */
export type OfferedFields = ReadonlyMap<string, ReadingQuantity | undefined>

/** The part of `getWireableFields` this reads. */
export interface OfferedCaps {
  readonly caps: readonly {
    readonly cap: string
    readonly fields: readonly {
      readonly path: string
      /** A field of one item of a list: not one value. */
      readonly item?: boolean | undefined
      readonly quantity?: ReadingQuantity | undefined
    }[]
  }[]
}

export const offeredKey = (cap: string, path: string): string => `${cap}|${path}`

export function offeredFieldsOf({ caps }: OfferedCaps): OfferedFields {
  return new Map(
    caps.flatMap(({ cap, fields }) =>
      fields
        .filter(({ item }) => item !== true)
        .map(({ path, quantity }) => [offeredKey(cap, path), quantity] as const),
    ),
  )
}

/** Whether the device offers anything of a capability: if not, its state is not worth a read. */
export function offersAnyOf(cap: string, offered: OfferedFields): boolean {
  const prefix = offeredKey(cap, '')
  return [...offered.keys()].some((key) => key.startsWith(prefix))
}

/**
 * One value of a state, `undefined` when the device does not offer the field or the state does not
 * have it. A field that holds more than one value is not read as one.
 */
export function offeredValue(
  state: unknown,
  cap: string,
  path: string,
  offered: OfferedFields,
): unknown {
  if (!offered.has(offeredKey(cap, path))) return undefined
  const value = getByPath(state, path)
  return typeof value === 'object' && value !== null ? undefined : maskUrlCredentialsDeep(value)
}

/** The state of one cap with nothing in it but the values the device offers. */
export function offeredState(
  state: unknown,
  cap: string,
  offered: OfferedFields,
): Readonly<Record<string, unknown>> {
  const prefix = offeredKey(cap, '')
  let out: Record<string, unknown> = {}
  for (const key of offered.keys()) {
    if (!key.startsWith(prefix)) continue
    const path = key.slice(prefix.length)
    const value = offeredValue(state, cap, path, offered)
    if (value !== undefined) out = setByPath(out, path, value)
  }
  return out
}
