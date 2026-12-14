/**
 * Two exposed devices with the same spoken name make an Alexa voice command ambiguous
 * (planning#1136). The comparison ignores case and every whitespace run; a clash is
 * reported (a warning), never refused.
 */
export interface SpokenNameEntry {
  readonly deviceId: number
  readonly name: string
}

export function spokenNameKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, '')
}

/** The other exposed devices that share `subject`'s spoken name. */
export function spokenNameClashes(
  subject: SpokenNameEntry,
  others: readonly SpokenNameEntry[],
): readonly SpokenNameEntry[] {
  const key = spokenNameKey(subject.name)
  if (key === '') return []
  return others.filter((o) => o.deviceId !== subject.deviceId && spokenNameKey(o.name) === key)
}
