/** The page a person had open, of each dashboard. Pure: what was remembered may be anything. */

export type RememberedPages = Readonly<Record<string, string>>

export function rememberedPages(value: unknown): RememberedPages {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter((one): one is [string, string] => typeof one[1] === 'string'),
  )
}

/** The remembered page where the dashboard still has it, else its first. */
export function chosenPageOf<T extends { readonly id: string }>(
  pages: readonly T[],
  remembered: string | undefined,
): T | undefined {
  return pages.find(({ id }) => id === remembered) ?? pages[0]
}

/** Without the dashboards that are not listed any more: what is remembered does not grow for ever. */
export function keptPages(
  pages: RememberedPages,
  listed: readonly { readonly id: string }[],
): RememberedPages {
  const ids = new Set(listed.map(({ id }) => id))
  return Object.fromEntries(Object.entries(pages).filter(([id]) => ids.has(id)))
}
