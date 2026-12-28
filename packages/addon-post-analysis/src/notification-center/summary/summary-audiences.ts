/**
 * Who gets which digest (planning#1504). A person who stopped a camera gets the digest WITHOUT it:
 * its tiles, its counts and its frames in the model's sentence. Everybody else shares one digest,
 * so a household with no stop builds exactly one, as before.
 */
import type { NcRuleTarget } from '@dominevo/types'
import type { NcStoppedDevicesOf } from '../my-device-stop-verdict.js'

export interface NcSummaryAudience {
  readonly targets: readonly NcRuleTarget[]
  /** The cameras left out for these targets. */
  readonly without: ReadonlySet<number>
  /** Every one of them stopped every camera: the rows are ended at the send, no media is read. */
  readonly unheard?: true
}

/**
 * Group the targets by the cameras their owner stopped, among the ones the window holds. A target
 * whose owner stopped EVERY one of them still gets a row, with every camera on it: the send gate
 * ends it, and the history says why it was not sent. An opted-out target is asked nothing.
 */
export async function summaryAudiences(input: {
  readonly ruleId: string
  readonly targets: readonly NcRuleTarget[]
  readonly optedOut: readonly string[]
  readonly cameras: readonly number[]
  readonly stoppedDevicesOf: NcStoppedDevicesOf | undefined
}): Promise<readonly NcSummaryAudience[]> {
  const { ruleId, cameras, stoppedDevicesOf } = input
  const isOut = ({ targetId }: NcRuleTarget): boolean => input.optedOut.includes(targetId)
  const out = input.targets.filter(isOut)
  const whole: NcRuleTarget[] = []
  const unheard: NcRuleTarget[] = []
  const partial = new Map<string, { targets: NcRuleTarget[]; without: ReadonlySet<number> }>()
  for (const target of input.targets.filter((one) => !isOut(one))) {
    const stopped = await stoppedDevicesOf?.({
      ruleId,
      targetId: target.targetId,
      deviceIds: cameras,
    })
    if (stopped === undefined || stopped.size === 0) {
      whole.push(target)
      continue
    }
    if (cameras.every((id) => stopped.has(id))) {
      unheard.push(target)
      continue
    }
    const key = [...stopped].toSorted((a, b) => a - b).join(',')
    const group = partial.get(key) ?? { targets: [], without: stopped }
    group.targets.push(target)
    partial.set(key, group)
  }
  const none: ReadonlySet<number> = new Set()
  const heard: NcSummaryAudience[] = [
    ...(whole.length > 0 ? [{ targets: whole, without: none }] : []),
    ...partial.values(),
  ]
  const audiences: readonly NcSummaryAudience[] =
    unheard.length > 0
      ? [...heard, { targets: unheard, without: none, unheard: true }]
      : heard.length > 0
        ? heard
        : [{ targets: [], without: none }]
  // An opted-out target gets no row, but the rule still names it: it rides with the first digest.
  return audiences.map((audience, at) =>
    at === 0 ? { ...audience, targets: [...audience.targets, ...out] } : audience,
  )
}
