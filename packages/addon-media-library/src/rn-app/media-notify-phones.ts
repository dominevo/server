/**
 * media-notify-phones — the phones of the person signed in, as destinations of a notification. The
 * destinations a rule may name do not say whose they are, and an administrator is offered everybody's:
 * which ones are "mine" is the hub's list of the person's own devices.
 */
import type { AppRuleTargetOption, KitSelectorGroup } from '@dominevo/viewer-kit'
import { isRecord } from './media-notify-times.js'

const PHONE_TARGET = 'dominevo-app-'

/** The destination of a phone, as the hub names it (`appTargetId`). */
export const phoneTargetId = (deviceId: number): string => `${PHONE_TARGET}${deviceId}`

/** The answer of `personalDeviceApp.listMine`; `null` when it cannot be read. */
export function parseMyPhones(raw: unknown): ReadonlySet<string> | null {
  if (!Array.isArray(raw)) return null
  const ids = raw
    .map((entry: unknown) => (isRecord(entry) ? entry['deviceId'] : undefined))
    .filter((id) => typeof id === 'number')
  return ids.length === raw.length ? new Set(ids.map(phoneTargetId)) : null
}

export interface PhoneGroupTexts {
  readonly mine: string
  readonly others: string
  readonly off: string
}

/**
 * What a person picks from: their own phones first. Another person's phone is not offered; one that
 * is chosen already stays in the list, so it can be taken away.
 */
export function phoneGroups(
  options: readonly AppRuleTargetOption[],
  mine: ReadonlySet<string>,
  chosen: readonly string[],
  texts: PhoneGroupTexts,
): readonly KitSelectorGroup[] {
  const own = options.filter(({ id }) => mine.has(id))
  const others = options.filter(
    ({ id }) => !mine.has(id) && (!id.startsWith(PHONE_TARGET) || chosen.includes(id)),
  )
  return [
    { id: 'mine', title: texts.mine, held: own },
    { id: 'others', title: texts.others, held: others },
  ]
    .filter(({ held }) => held.length > 0)
    .map(({ id, title, held }) => ({
      id,
      title,
      options: held.map((option) => ({
        value: option.id,
        label: option.label,
        ...(option.enabled === false ? { detail: texts.off } : {}),
      })),
    }))
}
