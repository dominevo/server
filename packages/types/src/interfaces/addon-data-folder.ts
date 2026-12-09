import { z } from 'zod'

/**
 * `AddonDataFolder` — one data folder an addon declares in its manifest
 * (`dominevo.addons[].dataFolders`), with the policy the system backup applies
 * to it. The path is relative to the addon's own data dir
 * (`<dataDir>/addons-data/<addonId>/`), so a declaration can never reach
 * another addon's folders.
 *
 * - `never`: never archived (recreatable bulk: caches, thumbnails, tool builds).
 * - `optional`: not archived by default; offered as an extra the operator may
 *   tick when creating a backup.
 * - `always`: archived. The default for anything undeclared.
 */
export const AddonDataFolderPolicySchema = z.enum(['never', 'optional', 'always'])
export type AddonDataFolderPolicy = z.infer<typeof AddonDataFolderPolicySchema>

export const AddonDataFolderSchema = z.object({
  /** Relative to `addons-data/<addonId>/`; no `..`, never absolute. */
  path: z.string(),
  policy: AddonDataFolderPolicySchema,
  /** Short English label shown to the operator. */
  label: z.string().min(1),
})
export type AddonDataFolder = z.infer<typeof AddonDataFolderSchema>

/** What the loader reports per addon: its id and the folders it declared. */
export interface AddonDataFolderDeclarer {
  readonly addonId: string
  readonly folders: readonly AddonDataFolder[]
}

const ADDON_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

function refuse(addonId: string, why: string): never {
  throw new Error(`addon "${addonId}": invalid dataFolders — ${why}`)
}

/** A relative, forward-slash, `..`-free path; throws a clear error otherwise. */
function normaliseFolderPath(addonId: string, raw: string): string {
  if (raw.includes('\0')) refuse(addonId, `path ${JSON.stringify(raw)} contains a NUL byte`)
  if (raw.includes('\\') || /^[A-Za-z]:/.test(raw) || raw.startsWith('/')) {
    refuse(addonId, `path ${JSON.stringify(raw)} must be relative with "/" separators`)
  }
  const segments = raw.split('/').filter((s) => s.length > 0 && s !== '.')
  if (segments.length === 0) refuse(addonId, `path ${JSON.stringify(raw)} names no folder`)
  if (segments.includes('..')) {
    refuse(addonId, `path ${JSON.stringify(raw)} must stay inside the addon's own data dir`)
  }
  return segments.join('/')
}

/**
 * Validate an addon's `dataFolders` declaration at manifest load. Returns the
 * folders with normalised paths; throws an Error naming the addon and the
 * offending path, so the addon loader reports a load failure instead of
 * quietly letting a bad entry exclude (or leak) the wrong folder.
 */
export function validateAddonDataFolders(addonId: string, raw: unknown): AddonDataFolder[] {
  if (!ADDON_ID_PATTERN.test(addonId)) {
    refuse(addonId, 'the addon id is not a plain directory name')
  }
  if (!Array.isArray(raw)) refuse(addonId, 'dataFolders must be an array')
  const seen = new Set<string>()
  const out: AddonDataFolder[] = []
  for (const item of raw) {
    const parsed = AddonDataFolderSchema.safeParse(item)
    if (!parsed.success) {
      refuse(addonId, parsed.error.issues.map((i) => i.message).join('; '))
    }
    const folderPath = normaliseFolderPath(addonId, parsed.data.path)
    if (seen.has(folderPath)) refuse(addonId, `duplicate path ${JSON.stringify(folderPath)}`)
    seen.add(folderPath)
    out.push({ ...parsed.data, path: folderPath })
  }
  return out
}

/** The dataDir-relative prefix of an addon's declared folder. */
export function backupFolderPrefix(addonId: string, folderPath: string): string {
  return `addons-data/${addonId}/${folderPath}`
}
