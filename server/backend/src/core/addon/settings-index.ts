/**
 * The searchable index of system and addon settings (planning#810).
 *
 * Walks the system-config bootstrap form and every loaded (addon, cap, scope)
 * scoped-settings schema and flattens them into one entry per section and per
 * field. A source that fails or does not answer is REPORTED in `errors` beside
 * what did answer — never silently empty, never fabricated (D393, D315).
 * Device settings are not indexed.
 */
import type {
  ConfigUISchema,
  ConfigUISchemaWithValues,
  IScopedLogger,
  ScopedSettingsScope,
  SettingsIndex,
  SettingsIndexEntry,
  SettingsIndexError,
} from '@dominevo/types'

/** Where the system-config form's entries are addressed from. */
export const BOOTSTRAP_ADDON_ID = 'system-config'
export const BOOTSTRAP_CAP = 'bootstrap'

/** A schema as served: `unknown` fields, narrowed here (the cap output types them loosely). */
interface IndexedSchema {
  readonly sections: ReadonlyArray<{
    readonly id: string
    readonly title: string
    readonly titleKey?: string
    readonly description?: string
    readonly descriptionKey?: string
    readonly fields: readonly unknown[]
  }>
}

export interface ScopedDeclaration {
  readonly cap: string
  readonly scope: ScopedSettingsScope
}

/** What the index reads from; the hub wires the real ones, a spec wires fakes. */
export interface SettingsIndexSources {
  /** The system-config form; throws when it cannot be read. */
  readonly readBootstrapForm: () => Promise<ConfigUISchema>
  /** Ids of the addons that may serve scoped settings. */
  readonly listAddonIds: () => readonly string[]
  /**
   * `null`: the addon serves no scoped settings (it has no such method, or the forked dispatch
   * is not offered) - "declares nothing", not a failure. A throw is a failure.
   */
  readonly listScoped: (addonId: string) => Promise<readonly ScopedDeclaration[] | null>
  /** `null`: the capability declares nothing for the scope. */
  readonly getScoped: (
    addonId: string,
    cap: string,
    scope: ScopedSettingsScope,
  ) => Promise<ConfigUISchema | null>
}

/** Field types that carry no setting of their own. */
const NON_SETTING_TYPES: ReadonlySet<string> = new Set([
  'separator',
  'info',
  'qr-code',
  'widget',
  'button',
])

/** True for an answer shaped like a settings form (the custom-action answer is `unknown`). */
export function isSettingsForm(raw: unknown): raw is ConfigUISchemaWithValues {
  return isRecord(raw) && Array.isArray(raw['sections'])
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** Every labelled field of `fields`, descending into groups and sub-tabs. */
function* walkFields(fields: readonly unknown[]): Generator<Record<string, unknown>> {
  for (const field of fields) {
    if (!isRecord(field)) continue
    if (Array.isArray(field['fields'])) yield* walkFields(field['fields'])
    if (Array.isArray(field['tabs'])) {
      for (const tab of field['tabs']) {
        if (isRecord(tab) && Array.isArray(tab['fields'])) yield* walkFields(tab['fields'])
      }
    }
    const type = field['type']
    if (typeof type === 'string' && NON_SETTING_TYPES.has(type)) continue
    if (type === 'group' || type === 'sub-tabs') continue
    if (typeof field['key'] === 'string' && optionalString(field['label']) !== undefined) {
      yield field
    }
  }
}

interface EntryOrigin {
  readonly addonId: string
  readonly cap: string
  readonly scope: string
}

function entriesOf(schema: IndexedSchema, origin: EntryOrigin): SettingsIndexEntry[] {
  const out: SettingsIndexEntry[] = []
  for (const section of schema.sections) {
    const sectionRef = {
      ...origin,
      sectionId: section.id,
      section: {
        title: section.title,
        ...(section.titleKey !== undefined ? { titleKey: section.titleKey } : {}),
      },
    }
    out.push({
      ...sectionRef,
      label: section.title,
      ...(section.titleKey !== undefined ? { labelKey: section.titleKey } : {}),
      ...(optionalString(section.description) !== undefined
        ? { description: section.description }
        : {}),
      ...(section.descriptionKey !== undefined ? { descriptionKey: section.descriptionKey } : {}),
    })
    for (const field of walkFields(section.fields)) {
      const description = optionalString(field['description'])
      const labelKey = optionalString(field['labelKey'])
      const descriptionKey = optionalString(field['descriptionKey'])
      out.push({
        ...sectionRef,
        fieldKey: String(field['key']),
        label: String(field['label']),
        ...(labelKey !== undefined ? { labelKey } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(descriptionKey !== undefined ? { descriptionKey } : {}),
      })
    }
  }
  return out
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

interface SourceResult {
  readonly entries: SettingsIndexEntry[]
  readonly errors: SettingsIndexError[]
}

async function indexAddon(addonId: string, sources: SettingsIndexSources): Promise<SourceResult> {
  const entries: SettingsIndexEntry[] = []
  const errors: SettingsIndexError[] = []
  let declared: readonly ScopedDeclaration[] | null
  try {
    declared = await sources.listScoped(addonId)
  } catch (err: unknown) {
    return { entries, errors: [{ source: addonId, reason: reasonOf(err) }] }
  }
  if (declared === null) return { entries, errors }
  const schemas = await Promise.all(
    declared.map(async (decl) => {
      const source = `${addonId}/${decl.cap}/${decl.scope}`
      try {
        const schema = await sources.getScoped(addonId, decl.cap, decl.scope)
        return { decl, source, schema, error: null }
      } catch (err: unknown) {
        return { decl, source, schema: null, error: reasonOf(err) }
      }
    }),
  )
  for (const { decl, source, schema, error } of schemas) {
    if (error !== null) errors.push({ source, reason: error })
    else if (schema !== null) {
      entries.push(...entriesOf(schema, { addonId, cap: decl.cap, scope: decl.scope }))
    }
  }
  return { entries, errors }
}

export async function buildSettingsIndex(
  sources: SettingsIndexSources,
  logger: IScopedLogger,
): Promise<SettingsIndex> {
  const entries: SettingsIndexEntry[] = []
  const errors: SettingsIndexError[] = []

  try {
    const form = await sources.readBootstrapForm()
    entries.push(
      ...entriesOf(form, { addonId: BOOTSTRAP_ADDON_ID, cap: BOOTSTRAP_CAP, scope: BOOTSTRAP_CAP }),
    )
  } catch (err: unknown) {
    errors.push({ source: `${BOOTSTRAP_ADDON_ID}/${BOOTSTRAP_CAP}`, reason: reasonOf(err) })
  }

  const perAddon = await Promise.all(
    sources.listAddonIds().map((addonId) => indexAddon(addonId, sources)),
  )
  for (const result of perAddon) {
    entries.push(...result.entries)
    errors.push(...result.errors)
  }
  // One line per failed source on the hub: the operator sees a count, the log says which.
  for (const { source, reason } of errors) {
    logger.warn(`settings index: ${source} failed: ${reason}`, { meta: { source, reason } })
  }
  return { entries, errors }
}
