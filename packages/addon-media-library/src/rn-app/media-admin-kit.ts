/**
 * Whether the host's viewer kit carries what the administration section needs. A viewer older than
 * this plugin lacks `useKitIsAdmin` / `SettingsSchemaForm`; the section is then hidden, never broken.
 */
export function hasAdminKit(kit: {
  readonly SettingsSchemaForm?: unknown
  readonly useKitIsAdmin?: unknown
}): boolean {
  return typeof kit.SettingsSchemaForm === 'function' && typeof kit.useKitIsAdmin === 'function'
}
