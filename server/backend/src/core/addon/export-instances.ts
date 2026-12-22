/**
 * Creating an EXPORT instance for an assistant (planning#1455).
 *
 * `integrationInstances.createInstance` takes free `values` and serves every kind (an account, a
 * broker, an integration), so it is not offered to an assistant. This is the narrow door: only a
 * kind configured for `device-export`, only the plain values the addon's own form declares, never a
 * secret, and never a form that requires one. The create itself is the addon's own path — no
 * parallel store. Linking an account stays with the person.
 */
import {
  type ConfigFieldSummary,
  type ExportInstanceKind,
  type IIntegrationInstancesProvider,
  type IntegrationInstanceKind,
  type IScopedLogger,
  summarizeConfigFields,
} from '@dominevo/types'

/** The function cap an export kind is configured for. */
const EXPORT_FUNCTION_CAP = 'device-export'

const ADMIN_UI = 'create it in the admin UI, which also handles its secrets and its sign-in'

/** The part of an integration-instances provider the export door uses. */
export type ExportInstanceProvider = Pick<
  IIntegrationInstancesProvider,
  'describe' | 'instanceFormSchema' | 'listInstances' | 'createInstance' | 'setInstanceEnabled'
>

export interface ExportInstanceDeps {
  /** The addons that may hold an integration-instances provider. */
  readonly addonIds: () => readonly string[]
  readonly providerOf: (addonId: string) => ExportInstanceProvider | null
  readonly logger?: IScopedLogger
}

export interface CreateExportInstanceArgs {
  readonly addonId: string
  readonly kind?: string
  readonly name: string
  readonly values?: Readonly<Record<string, string | number | boolean>>
}

interface Resolved {
  readonly provider: ExportInstanceProvider
  readonly kind: IntegrationInstanceKind
  readonly fields: readonly ConfigFieldSummary[]
  readonly existing: readonly { readonly id: string; readonly name: string }[]
  readonly instanceMode: 'single' | 'multiple'
}

function exportKindsOf(
  description: Awaited<ReturnType<ExportInstanceProvider['describe']>>,
): readonly IntegrationInstanceKind[] {
  return (description.kinds ?? []).filter((k) => k.functionCap === EXPORT_FUNCTION_CAP)
}

async function formOf(
  provider: ExportInstanceProvider,
  kind: IntegrationInstanceKind,
): Promise<readonly ConfigFieldSummary[]> {
  return summarizeConfigFields(await provider.instanceFormSchema({ id: null, kind: kind.id }))
}

/** Why an assistant cannot create this kind right now; null when it can. */
function blockedReasonOf(
  fields: readonly ConfigFieldSummary[],
  instanceMode: 'single' | 'multiple',
  existingCount: number,
): string | null {
  const required = fields.filter((f) => f.secret && f.required).map((f) => f.label)
  if (required.length > 0) {
    return `its form requires a secret (${required.join(', ')}): ${ADMIN_UI}`
  }
  if (instanceMode === 'single' && existingCount > 0) {
    return 'this addon holds one instance and it already exists'
  }
  return null
}

export async function listExportInstanceKinds(
  deps: ExportInstanceDeps,
): Promise<readonly ExportInstanceKind[]> {
  const out: ExportInstanceKind[] = []
  for (const addonId of deps.addonIds()) {
    const provider = deps.providerOf(addonId)
    if (provider === null) continue
    const description = await provider.describe()
    const kinds = exportKindsOf(description)
    if (kinds.length === 0) continue
    const instances = await provider.listInstances({})
    for (const kind of kinds) {
      const existing = instances
        .filter((i) => i.kind === kind.id)
        .map((i) => ({ id: i.id, name: i.name }))
      const fields = await formOf(provider, kind)
      out.push({
        addonId,
        kind: kind.id,
        label: kind.label,
        instanceMode: description.instanceMode,
        existing,
        fields,
        blockedReason: blockedReasonOf(fields, description.instanceMode, existing.length),
      })
    }
  }
  return out
}

async function resolve(
  deps: ExportInstanceDeps,
  args: CreateExportInstanceArgs,
): Promise<Resolved> {
  const provider = deps.addonIds().includes(args.addonId) ? deps.providerOf(args.addonId) : null
  if (provider === null) {
    throw new Error(
      `${args.addonId} is not an addon that holds instances: list the exporters first`,
    )
  }
  const description = await provider.describe()
  const kinds = exportKindsOf(description)
  if (kinds.length === 0) {
    throw new Error(
      `${args.addonId} is not an export: an assistant creates export instances only; ${ADMIN_UI}`,
    )
  }
  let kind: IntegrationInstanceKind | undefined
  if (args.kind !== undefined) {
    kind = kinds.find((k) => k.id === args.kind)
    if (kind === undefined) {
      throw new Error(
        `kind "${args.kind}" is not an export kind of ${args.addonId} (export kinds: ${kinds.map((k) => k.id).join(', ')})`,
      )
    }
  } else if (kinds.length === 1) {
    kind = kinds[0]
  } else {
    throw new Error(
      `${args.addonId} has several export kinds: name the kind (${kinds.map((k) => k.id).join(', ')})`,
    )
  }
  if (kind === undefined) throw new Error(`${args.addonId} has no export kind`)
  const instances = await provider.listInstances({})
  const existing = instances
    .filter((i) => i.kind === kind.id)
    .map((i) => ({ id: i.id, name: i.name }))
  const fields = await formOf(provider, kind)
  const blocked = blockedReasonOf(fields, description.instanceMode, existing.length)
  if (blocked !== null) throw new Error(`cannot create a ${kind.label}: ${blocked}`)
  const declared = new Map(fields.map((f) => [f.key, f]))
  for (const key of Object.keys(args.values ?? {})) {
    const field = declared.get(key)
    if (field === undefined) {
      throw new Error(
        `"${key}" is not a field of the ${kind.label} form (fields: ${[...declared.keys()].join(', ')})`,
      )
    }
    if (field.secret) {
      throw new Error(
        `"${key}" is a secret: it is never given to an assistant; set it in the admin UI`,
      )
    }
  }
  return { provider, kind, fields, existing, instanceMode: description.instanceMode }
}

export async function previewExportInstance(
  deps: ExportInstanceDeps,
  args: CreateExportInstanceArgs,
) {
  const resolved = await resolve(deps, args)
  return {
    addonId: args.addonId,
    kind: resolved.kind.id,
    kindLabel: resolved.kind.label,
    name: args.name,
    values: { ...(args.values ?? {}) },
    existing: resolved.existing,
  }
}

export async function createExportInstance(
  deps: ExportInstanceDeps,
  args: CreateExportInstanceArgs,
) {
  const resolved = await resolve(deps, args)
  const created = await resolved.provider.createInstance({
    name: args.name,
    kind: resolved.kind.id,
    ...(args.values !== undefined ? { values: { ...args.values } } : {}),
  })
  try {
    await resolved.provider.setInstanceEnabled({ id: created.id, enabled: true })
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    deps.logger?.error('export instance created but not enabled', {
      tags: { addonId: args.addonId },
      meta: { instanceId: created.id, kind: resolved.kind.id, reason },
    })
    throw new Error(
      `the ${resolved.kind.label} "${args.name}" was created as ${created.id} but is NOT enabled (${reason}): it already exists, so do not create another; enable ${created.id} in the admin UI or retry the enable`,
    )
  }
  return {
    id: created.id,
    addonId: args.addonId,
    kind: resolved.kind.id,
    name: args.name,
    enabled: true,
  }
}
