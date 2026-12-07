import { catalogNamespaceOf, SERVER_NAMESPACE, type CatalogRegistry } from '@dominevo/server/system'

/**
 * Loads a package's optional `i18n/<lang>.json` catalogs (D863) into
 * `registry`, replacing what the package loaded before. The core `server`
 * namespace is the exception: its texts are bundled into the registry at
 * creation, and `@dominevo/server` is the package that owns it, so a reload
 * from the closure directory must never clear it (every `server:*` key — the
 * app sign-in page, route error texts — would render as a raw key).
 */
export function loadPackageCatalogs(
  registry: CatalogRegistry,
  packageName: string,
  addonDir: string | undefined,
): void {
  if (addonDir === undefined) return
  const ns = catalogNamespaceOf(packageName)
  if (ns === SERVER_NAMESPACE) return

  registry.clear(ns)
  registry.loadAddonDir(ns, addonDir)
}
