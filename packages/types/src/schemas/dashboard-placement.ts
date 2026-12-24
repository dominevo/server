/** Every way `placed` is not exactly `expected`, once each. */
export function placementProblems(
  placed: readonly string[],
  expected: readonly string[],
  kind: 'section' | 'widget',
): readonly string[] {
  const known = new Set(expected)
  const seen = new Set<string>()
  const problems: string[] = []
  for (const id of placed) {
    if (!known.has(id)) problems.push(`"${id}" names no ${kind} here`)
    else if (seen.has(id)) problems.push(`${kind} "${id}" is placed more than once`)
    seen.add(id)
  }
  for (const id of expected) {
    if (!seen.has(id)) problems.push(`${kind} "${id}" is not placed`)
  }
  return problems
}
