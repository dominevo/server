/**
 * What a link stores, from its parameters. "Off when the source ends" is kept only while every
 * source of the link is a two-state reading: it leaves with the first source that has no end
 * (a button, a camera), because such a link is refused and a refused link cannot be saved at all.
 */
import {
  allTwoStateSources,
  type LinkedTriggerActionParams,
  linkedTriggerActionValues,
  type TemplateInputValues,
} from '@dominevo/types'

export function withSettledWait(params: LinkedTriggerActionParams): LinkedTriggerActionParams {
  if (params.onForSourceEnds !== true || allTwoStateSources(params.sources)) return params
  const { onForSourceEnds: _ends, ...rest } = params
  return rest
}

export function linkValues(params: LinkedTriggerActionParams): TemplateInputValues {
  return linkedTriggerActionValues(withSettledWait(params))
}
