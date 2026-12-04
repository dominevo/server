/**
 * flatten — the page's nested catalogs (`overview.ack`, `devices.unreach` …) as the flat key → text map
 * the app's translator reads, so the app and the admin page speak with one set of strings.
 */
export interface NestedCatalog {
  readonly [key: string]: string | NestedCatalog
}

export function flattenCatalog(
  nested: NestedCatalog,
  prefix = '',
): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(nested)) {
    const path = prefix === '' ? key : `${prefix}.${key}`
    if (typeof value === 'string') out[path] = value
    else Object.assign(out, flattenCatalog(value, path))
  }
  return out
}
