/**
 * What a Customize kind says it does NOT need (D1098), as data with no UI in
 * it: the registry reads every `notNeeded` / `notTogglable` reason from here,
 * and `scripts/check-customize-coverage.ts` imports this module (the registry
 * itself imports the UI and cannot load under tsx), so a reason the guard
 * judged is the one the registry carries. A kind has no gaps: a piece it lacks
 * is stated here with its reason, never typed as a gap.
 */
export const CUSTOMIZE_REASONS = {
  'follow-switch.dialog':
    'a switch with nothing to pick: ON stores nothing, OFF stores the opt-out',
  'follow-switch.remove':
    'turning the switch back on IS the removal: it drops the opt-out, and asks first when it discards a rule the operator wrote',
  'follow-switch.linkedSide':
    "the stored record is the opt-out flag of the device's own running row and names no other device",
  'config-extension.remove':
    'a configuration is edited, never removed; a preset inside the card is deleted through a confirm',
  'config-extension.enabled':
    'the configuration lives in the owning capability, which stores no enabled flag',
  'linked-devices.enabled': 'a slot value lists linked devices and has no enabled flag',
  'linked-actions.discriminant':
    'the store is the discriminant: the links live in actions.setLinks, beside no other record',
  'linked-actions.enabled': 'a link to an action is present or absent; it has no enabled flag',
  'linked-actions.linkedSide':
    "actions are hub records and the link is {deviceId, actionIds} on the device that lists them: no other device's record names this one. A step that targets devices belongs to the action's own record, not to this kind",
} as const

export type CustomizeReasonKey = keyof typeof CUSTOMIZE_REASONS

/** A reason shorter than this is a placeholder, not an explanation. */
export const MIN_REASON_LENGTH = 20
