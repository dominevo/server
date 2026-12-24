/**
 * Whether a person sees, now, every device a rule names. One read per device and person for the
 * life of one question, so a list that names the same camera ten times asks once.
 */
import {
  ruleDevicesOf,
  type IScopedLogger,
  type Locale,
  type RuleKind,
  type SourceRule,
} from '@dominevo/types'
import { invalidDevices, refused, type Invalid, type Refused } from './rule-refusals.js'

/** Which of `userIds` see the device now. A throw is "could not be read", never "nobody". */
export type WhoSeesDevice = (
  deviceId: number,
  userIds: readonly string[],
) => Promise<readonly string[]>

export interface DeviceSight {
  /** The devices of `deviceIds` the person does not see; `null` when that cannot be read. */
  hiddenFrom(userId: string, deviceIds: readonly number[]): Promise<readonly number[] | null>
}

export function createDeviceSight(whoSees: WhoSeesDevice, logger: IScopedLogger): DeviceSight {
  const asked = new Map<string, Promise<boolean | null>>()

  async function ask(userId: string, deviceId: number): Promise<boolean | null> {
    try {
      return (await whoSees(deviceId, [userId])).includes(userId)
    } catch (error) {
      logger.warn('notification rules: who sees a device cannot be read', {
        tags: { deviceId },
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return null
    }
  }

  return {
    hiddenFrom: async (userId, deviceIds) => {
      const answers = await Promise.all(
        deviceIds.map((deviceId) => {
          const key = `${String(deviceId)}:${userId}`
          const answer = asked.get(key) ?? ask(userId, deviceId)
          asked.set(key, answer)
          return answer
        }),
      )
      const hidden = deviceIds.filter((_, index) => answers[index] === false)
      return hidden.length === 0 && answers.includes(null) ? null : hidden
    },
  }
}

/** `null`: the owner may have a rule with this config. A house rule is not judged. */
export async function judgeDevices(
  sight: DeviceSight,
  kind: Pick<RuleKind, 'deviceFields'>,
  ownerUserId: string | null,
  config: SourceRule['config'],
  locale: Locale | undefined,
): Promise<Refused | Invalid | null> {
  const { deviceIds, unreadable } = ruleDevicesOf(kind.deviceFields, config)
  if (unreadable.length > 0) return invalidDevices(unreadable, locale)
  if (ownerUserId === null || deviceIds.length === 0) return null
  const hidden = await sight.hiddenFrom(ownerUserId, deviceIds)
  if (hidden === null) return refused('devices-unreadable', locale)
  return hidden.length === 0 ? null : refused('device-not-visible', locale, hidden)
}
