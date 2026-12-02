/**
 * Which npm packages the addon-package path accepts (planning#868).
 *
 * An addon is any package whose `package.json` declares a non-empty
 * `dominevo.addons[]`, whatever its npm scope. The framework/system tier
 * (`@dominevo/server` and the packages it folds in) is `@dominevo/*` only and
 * ships through `applyServerUpdate`; it is held back by
 * `AUTO_UPDATE_EXCLUDED_PACKAGES` and `isProtected`, and a package outside the
 * `@dominevo/` scope can never carry one of those names.
 */

/** The scope of first-party packages, which are admitted by name as before. */
export const FIRST_PARTY_SCOPE_PREFIX = '@dominevo/'

/** npm's own naming rule: lowercase, optionally scoped, no path separators or dots-only segments. */
const NPM_PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/

export function isFirstPartyPackage(name: string): boolean {
  return name.startsWith(FIRST_PARTY_SCOPE_PREFIX)
}

export function isValidPackageName(name: string): boolean {
  return name.length <= 214 && NPM_PACKAGE_NAME_RE.test(name)
}

/** True when `manifest` (a package.json or registry version document) declares at least one addon. */
export function declaresAddons(manifest: unknown): boolean {
  if (typeof manifest !== 'object' || manifest === null) return false
  const dominevo: unknown = Reflect.get(manifest, 'dominevo')
  if (typeof dominevo !== 'object' || dominevo === null) return false
  const addons: unknown = Reflect.get(dominevo, 'addons')
  return Array.isArray(addons) && addons.length > 0
}

export type PackageRefusalReason = 'invalid-name' | 'not-an-addon'

export type PackageAdmission =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly reason: PackageRefusalReason
      readonly message: string
    }

export function admitPackage(name: string, manifest: unknown): PackageAdmission {
  return admitPackageDeclaring(name, declaresAddons(manifest))
}

/**
 * Decide whether `name` may be installed, given whether its manifest (the
 * tarball's package.json or the registry version document) declares addons. A
 * first-party package is admitted by name, any other must prove it is an addon.
 */
export function admitPackageDeclaring(name: string, addonsDeclared: boolean): PackageAdmission {
  if (!isValidPackageName(name)) {
    return {
      ok: false,
      reason: 'invalid-name',
      message: `"${name}" is not a valid npm package name`,
    }
  }
  if (isFirstPartyPackage(name) || addonsDeclared) return { ok: true }
  return {
    ok: false,
    reason: 'not-an-addon',
    message: `"${name}" is not an addon: its package.json declares no dominevo.addons[]`,
  }
}
