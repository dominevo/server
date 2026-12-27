/**
 * What an addon needs to offer its own notification rules
 * (`@dominevo/types/notification-source`, planning#1504): the capability, its schemas, and the
 * reading of a rule's devices for the moment it fires.
 *
 * Its own entry, NOT part of `@dominevo/types/addon`: every forked runner loads that one, and
 * these schemas would cost each of them memory for the few addons that offer rules (D28).
 */
export {
  ListRuleKindsInputSchema,
  ListSourceRulesInputSchema,
  notificationSourceCapability,
  RuleChangeResultSchema,
  RuleIssueSchema,
  RuleKindSchema,
  RuleTargetsSchema,
  SaveSourceRuleInputSchema,
  SourceRuleListSchema,
  SourceRuleSchema,
  TestSourceRuleInputSchema,
  UnreadableSourceRuleSchema,
} from './capabilities/notification-source.cap.js'
export type {
  INotificationSourceProvider,
  ListRuleKindsInput,
  ListSourceRulesInput,
  RuleChangeResult,
  RuleIssue,
  RuleKind,
  RuleTargets,
  SaveSourceRuleInput,
  SourceRule,
  SourceRuleList,
  TestSourceRuleInput,
  UnreadableSourceRule,
} from './capabilities/notification-source.cap.js'
export {
  defaultDelivery,
  keepInFrontField,
  keepInFrontMinOf,
  RuleDeliverySchema,
  StoredRuleDeliverySchema,
} from './notification/keep-in-front.js'
export type {
  KeepInFrontField,
  KeepInFrontMin,
  RuleDelivery,
} from './notification/keep-in-front.js'
export { ruleDevicesOf } from './capabilities/source-rule-devices.js'
export type { RuleDevices } from './capabilities/source-rule-devices.js'
