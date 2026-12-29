/**
 * This editor's form as `@dominevo/types` judges "Opens on" (`opens-on-choices.ts`, planning#1715):
 * which choices are possible and why the others are not is answered there, for every editor.
 */
import { eventRuleOpensOn as judgeEventRule, type OpensOnRule, ruleKindOf } from '@dominevo/types'
import type { NcRuleFormState } from './rule-form-state'
import { projectRuleScope } from './rule-scope-model'

type EventRuleForm = Pick<
  NcRuleFormState,
  'delivery' | 'conditions' | 'deviceScope' | 'mediaGif' | 'mediaClip'
>

/** `cameras` undefined = the devices were not read yet: a chosen device may be one. */
export function eventRuleOpensOn(
  form: EventRuleForm,
  cameras: ReadonlySet<number> | undefined,
): OpensOnRule {
  return judgeEventRule(
    {
      kind: ruleKindOf(form),
      systemEvent: form.conditions.systemEvent,
      devices: projectRuleScope(form.deviceScope).include,
      sendsClip: form.mediaClip,
      sendsGif: form.mediaGif,
    },
    (id) => cameras?.has(id) ?? true,
  )
}
