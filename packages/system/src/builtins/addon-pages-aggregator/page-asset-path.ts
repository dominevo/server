/**
 * The path, inside an addon's `dist/`, of a file a page declares relative to
 * its PACKAGE root (`utilitiesCss: 'dist/page.utilities.css'`). The static
 * route `/api/addon-pages/<addonId>/*` serves from `dist/`, so the leading
 * `dist/` is the route's own root and goes away; a declaration that does not
 * start with `dist/` is not servable and yields `null`.
 */
export function distRelativePath(packageRelative: string): string | null {
  const normalized = packageRelative.replaceAll('\\', '/').replace(/^\.\//, '')
  if (!normalized.startsWith('dist/')) return null
  const inside = normalized.slice('dist/'.length)
  if (inside === '' || inside.split('/').includes('..')) return null
  return inside
}
