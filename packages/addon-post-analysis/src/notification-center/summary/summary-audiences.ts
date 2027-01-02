/**
 * Who gets which digest (planning#1504). A person who stopped a camera, or silenced it (D1352),
 * gets the digest WITHOUT it:
 * its tiles, its counts and its frames in the model's sentence. Everybody else shares one digest,
 * so a household with no stop builds exactly one, as before.
 */
import type { IScopedLogger, NcRuleTarget } from '@dominevo/types'
import type { NcStoppedDevicesOf } from '../my-device-stop-verdict.js'

export interface NcSummaryAudience {
  readonly targets: readonly NcRuleTarget[]
  /** The cameras left out for these targets. */
  readonly without: ReadonlySet<number>
  /** Every one of them stopped, or silenced, every camera: the rows are ended at the send, no media is read. */
  readonly unheard?: true
}

const NONE: ReadonlySet<number> = new Set()

/**
 * Group the targets by the cameras their owner stopped or silenced, among the ones the window holds. A target
 * whose owner stopped EVERY one of them, or silenced every one, still gets a row, with every camera
 * on it: the send gate ends it, and the history says why it was not sent. When only the two together
 * leave nothing, no gate would end the row, so there is none. An opted-out target is asked nothing.
 */
export async function summaryAudiences(input: {
  readonly ruleId: string
  readonly targets: readonly NcRuleTarget[]
  readonly optedOut: readonly string[]
  readonly cameras: readonly number[]
  readonly stoppedDevicesOf: NcStoppedDevicesOf | undefined
  readonly silencedDevicesOf?: NcStoppedDevicesOf
  readonly logger: IScopedLogger
}): Promise<readonly NcSummaryAudience[]> {
  const { ruleId, cameras, stoppedDevicesOf } = input
  const isOut = ({ targetId }: NcRuleTarget): boolean => input.optedOut.includes(targetId)
  const out = input.targets.filter(isOut)
  const whole: NcRuleTarget[] = []
  const unheard: NcRuleTarget[] = []
  const partial = new Map<string, { targets: NcRuleTarget[]; without: ReadonlySet<number> }>()
  for (const target of input.targets.filter((one) => !isOut(one))) {
    const query = { ruleId, targetId: target.targetId, deviceIds: cameras }
    const stopped = (await stoppedDevicesOf?.(query)) ?? NONE
    const silenced = (await input.silencedDevicesOf?.(query)) ?? NONE
    const left: ReadonlySet<number> = new Set([...stopped, ...silenced])
    if (left.size === 0) {
      whole.push(target)
      continue
    }
    if ([stopped, silenced].some((one) => cameras.every((id) => one.has(id)))) {
      unheard.push(target)
      continue
    }
    if (cameras.every((id) => left.has(id))) {
      for (const deviceId of cameras) {
        input.logger.info('summary not sent: every camera of it is stopped or silenced', {
          tags: { deviceId },
          meta: {
            ruleId,
            targetId: target.targetId,
            reason: silenced.has(deviceId) ? 'snooze' : 'my-device-stop',
          },
        })
      }
      continue
    }
    const key = [...left].toSorted((a, b) => a - b).join(',')
    const group = partial.get(key) ?? { targets: [], without: left }
    group.targets.push(target)
    partial.set(key, group)
  }
  const heard: NcSummaryAudience[] = [
    ...(whole.length > 0 ? [{ targets: whole, without: NONE }] : []),
    ...partial.values(),
  ]
  const audiences: readonly NcSummaryAudience[] =
    unheard.length > 0
      ? [...heard, { targets: unheard, without: NONE, unheard: true }]
      : heard.length > 0
        ? heard
        : [{ targets: [], without: NONE }]
  // An opted-out target gets no row, but the rule still names it: it rides with the first digest.
  return audiences.map((audience, at) =>
    at === 0 ? { ...audience, targets: [...audience.targets, ...out] } : audience,
  )
}
