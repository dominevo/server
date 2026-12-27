/**
 * Whether the host's viewer kit carries what the Notifications tab is made of: the notification rules
 * of the apps came with host API 29. On an older viewer there is no such tab, never a broken one.
 */
export interface NotifyKitParts {
  readonly useAppRules?: unknown
  readonly useRuleTargetsText?: unknown
  readonly RuleForm?: unknown
  readonly Selector?: unknown
  readonly Row?: unknown
  readonly ErrorState?: unknown
}

export function hasNotifyKit(kit: NotifyKitParts): boolean {
  return [
    kit.useAppRules,
    kit.useRuleTargetsText,
    kit.RuleForm,
    kit.Selector,
    kit.Row,
    kit.ErrorState,
  ].every((part) => typeof part === 'function')
}
