/**
 * Capabilities one door of the hub reads, through the registry, after it decided who may see what.
 * No addon and no other node calls them: the call is refused before a provider is looked for.
 */
export const DOOR_ONLY_CAPABILITIES: readonly string[] = [
  // The `services` door.
  'service-source',
  // The shared automation host: `core-blocks` alone feeds it.
  'automation-host',
]

/** The refusal of a call to a {@link DOOR_ONLY_CAPABILITIES}, in words. */
export function doorOnlyRefusal(capName: string, method: string): string | null {
  return DOOR_ONLY_CAPABILITIES.includes(capName)
    ? `"${capName}.${method}" is asked by its door on the hub alone`
    : null
}
