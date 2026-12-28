import {
  type AutomationRecipe,
  codeStepsLostByRewrite,
  type StoredAutomationCode,
} from '@dominevo/types'

/** Why a stored block is not written again as `next` with nobody watching, or null: a step may stop working (D1305). */
export function lostNamesReason(
  stored: StoredAutomationCode,
  next: AutomationRecipe,
): string | null {
  const [found] = codeStepsLostByRewrite(stored, next)
  if (found === undefined) return null
  const names = found.names.map((name) => `"${name}"`).join(', ')
  return `step ${found.step} ("Run code") seems to use ${names}, which a step can no longer reach`
}
