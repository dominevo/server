/** Every series captured from a capability field starts with this. */
export const CAP_KEY_PREFIX = 'cap:'

export function capSeriesKey(capName: string, fieldPath: string): string {
  return `${CAP_KEY_PREFIX}${capName}.${fieldPath}`
}
