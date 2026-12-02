/**
 * Display text of a declared address role. A declaring addon names its label and description
 * by key in ITS OWN catalog (`media-library:addressRole.media-library.media`); the admin's
 * i18next only loads its own `translation` namespace, so such a key is resolved through the
 * addon-namespace store (`translateAddonKey`), filled from the addon's `i18n/{en,it}.json`.
 * An unknown key reads as the declared English text, never as the key.
 */
import {
  registerAddonBundle,
  type TranslationTree,
  translateAddonKey,
  useAddonT,
} from '@dominevo/ui-library'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { DeclaredRoleColumn } from './address-table-model'

type CatalogLoader = () => Promise<unknown>

/** Every addon package's catalogs by path, each fetched on demand (like the framework catalogs). */
const ADDON_CATALOGS: Readonly<Record<string, CatalogLoader>> = import.meta.glob(
  '../../../../addon-*/i18n/{en,it}.json',
  { import: 'default' },
)

const CATALOG_PATH = /\/addon-([^/]+)\/i18n\/([A-Za-z-]+)\.json$/

/** `ns:path.to.key` → its parts; a key without a namespace is the admin's own. */
export function splitNamespacedKey(
  key: string,
): { readonly ns: string; readonly key: string } | null {
  const at = key.indexOf(':')
  return at <= 0 ? null : { ns: key.slice(0, at), key: key.slice(at + 1) }
}

function isTree(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** An addon catalog is flat dotted keys; the namespace store reads a tree. */
export function nestCatalog(flat: Readonly<Record<string, unknown>>): TranslationTree {
  const root: Record<string, string | TranslationTree> = {}
  for (const [dotted, value] of Object.entries(flat)) {
    if (typeof value !== 'string') continue
    const path = dotted.split('.')
    const leaf = path.pop() ?? dotted
    let node = root
    for (const segment of path) {
      const next = node[segment]
      if (typeof next === 'string') break
      const child: Record<string, string | TranslationTree> = next === undefined ? {} : { ...next }
      node[segment] = child
      node = child
    }
    node[leaf] = value
  }
  return root
}

const requested = new Set<string>()

/** Install one addon namespace's catalogs for the languages in use, once. */
async function loadAddonNamespace(ns: string, languages: readonly string[]): Promise<void> {
  for (const [file, load] of Object.entries(ADDON_CATALOGS)) {
    const match = CATALOG_PATH.exec(file)
    if (match === null || match[1] !== ns || !languages.includes(match[2] ?? '')) continue
    const id = `${ns}/${match[2]}`
    if (requested.has(id)) continue
    requested.add(id)
    const tree = await load().catch(() => null)
    if (isTree(tree)) registerAddonBundle(ns, match[2] ?? '', nestCatalog(tree))
  }
}

export interface DeclaredRoleText {
  readonly label: (role: DeclaredRoleColumn) => string
  readonly description: (role: DeclaredRoleColumn) => string | undefined
}

/** Resolves a declared role's label and description in the operator's language. */
export function useDeclaredRoleText(roles: readonly DeclaredRoleColumn[]): DeclaredRoleText {
  const { t } = useTranslation()
  // Subscribes to bundle registrations and the language, so a late catalog re-renders.
  const { lang } = useAddonT('address-role-text')
  const namespaces = [
    ...new Set(
      roles
        .flatMap((r) => [r.labelKey, r.descriptionKey])
        .flatMap((k) => {
          const parts = k === null ? null : splitNamespacedKey(k)
          return parts === null ? [] : [parts.ns]
        }),
    ),
  ].join(',')
  useEffect(() => {
    for (const ns of namespaces === '' ? [] : namespaces.split(',')) {
      void loadAddonNamespace(ns, ['en', lang])
    }
  }, [namespaces, lang])

  const resolve = (key: string | null, fallback: string): string => {
    if (key === null) return fallback
    const parts = splitNamespacedKey(key)
    if (parts === null) return t(key, fallback)
    const text = translateAddonKey(parts.ns, lang, parts.key)
    return text === parts.key ? fallback : text
  }
  return {
    label: (role) => resolve(role.labelKey, role.label),
    description: (role) =>
      role.description === null ? undefined : resolve(role.descriptionKey, role.description),
  }
}
