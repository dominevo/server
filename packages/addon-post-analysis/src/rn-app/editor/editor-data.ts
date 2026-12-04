/**
 * editor-data — the reads the rule editor draws from, over the kit's cap client and the addon's `nc.*`
 * actions. Every hook answers the slice the ported components read (`data`, `isError`, `isLoading`,
 * `isPending`), so a component moved over from the viewer keeps its shape. Answers are parsed
 * defensively: a malformed answer is an error, never a silent empty list.
 *
 * Not reachable from a plugin (the kit's client has no `nodes` router): the node directory and the
 * addon event kinds. They answer FAILED, so a stored id stays a removable chip (D49) and never
 * claims absence (D315).
 */
import { useEffect, useMemo, useState } from 'react'
import { useCapClient } from '@dominevo/viewer-kit'
import { z } from 'zod'
import type { NodeDirectory } from '@dominevo/types'
import type { NcInstalledPackageLike } from '@dominevo/types'
import { callAddonAction, callNcAction, useNcMe, useNcRead, type NcData } from '../nc-api.js'
import { NOTIFIERS_ADDON_ID, NcTargetInstanceListSchema, ownTargets } from '../nc-model.js'
import { choicesFrom } from '../form/choices.js'
import {
  NcConditionCatalogResultSchema,
  NcGetRuleAiResultSchema,
  NcListAiProfilesResultSchema,
  NcListRulesResultSchema,
  NcTargetKindsResultSchema,
  NcTemplateCatalogResultSchema,
  NcTemplatePreviewResultSchema,
  type NcAiProfile,
  type NcConditionDescriptor,
  type NcRuleAi,
  type NcViewerRule,
  type TargetKind,
  type NcTaxonomy,
  type NcTemplatePreviewInput,
  type NcTemplatePreviewResult,
  type NcTemplateVarContext,
  type NcTemplateVarDescriptor,
  type Target,
} from '../form/nc-wire.js'
import type { CameraZoneList } from '../form/zone-choices.js'
import {
  mergeZoneLists,
  parseZoneList,
  parseZoneOutlines,
  type NcZoneRef,
  type ZoneOutline,
} from '../form/zones.js'
import { hubKeepsSummaryDelivery } from '../form/system-event-delivery.js'
import { selectTemplateCatalog } from '../form/template-field.js'
import { adminVerdictFrom, type AdminVerdict } from '../form/admin-verdict.js'
import type { ListedAddonEventKindLike } from '../form/addon-event-picker.helpers.js'

/** The slice of a query the ported components read. */
export interface QueryLike<T> {
  readonly data: T | undefined
  readonly isError: boolean
  readonly isLoading: boolean
  readonly isPending: boolean
  readonly refetch: () => void
}

/** A read of the app's own (`useNcRead`) as the ported components' query slice. */
export function queryOf<T>(read: NcData<T>): QueryLike<T> {
  return queryOfSelect(read, (data) => data)
}

/** The same, one slice of the answer. */
export function queryOfSelect<T, U>(read: NcData<T>, select: (data: T) => U): QueryLike<U> {
  const data = read.data === undefined ? undefined : select(read.data)
  return {
    data,
    isError: read.error !== null && read.data === undefined,
    isLoading: read.loading,
    isPending: data === undefined && read.error === null,
    refetch: read.reload,
  }
}

const NEVER: QueryLike<never> = {
  data: undefined,
  isError: true,
  isLoading: false,
  isPending: false,
  refetch: () => undefined,
}

// ── cameras and devices ────────────────────────────────────────────────────

export interface EditorCamera {
  readonly id: number
  readonly name: string
  readonly online: boolean
}

const CameraRowsSchema = z.array(
  z.object({
    id: z.number().int(),
    name: z.string().optional(),
    online: z.boolean().optional(),
    isCamera: z.boolean().optional(),
  }),
)

function cameraName(id: number, name: string | undefined): string {
  const trimmed = name?.trim() ?? ''
  return trimmed.length > 0 ? trimmed : `Device #${id}`
}

/** The cameras (`deviceManager.listAll`, slim). `includeHidden` is the viewer's per-device preference: not kept here. */
export function useCameras(
  _options: { readonly includeHidden?: boolean } = {},
): QueryLike<readonly EditorCamera[]> {
  const client = useCapClient()
  const read = useNcRead('editor:cameras', async () =>
    CameraRowsSchema.parse(
      await client.query('deviceManager', 'listAll', { isCamera: true, projection: 'slim' }),
    )
      .filter((row) => row.isCamera !== false)
      .map(
        (row): EditorCamera => ({
          id: row.id,
          name: cameraName(row.id, row.name),
          online: row.online !== false,
        }),
      ),
  )
  return queryOf(read)
}

/** A device the lookup named. */
export interface EditorDevice {
  readonly id: number
  readonly name: string
}

/** A targeted read of just these devices (never the fleet). */
export function useDevicesByIds(ids: readonly number[]): QueryLike<readonly EditorDevice[]> {
  const client = useCapClient()
  const sorted = [...new Set(ids)].sort((a, b) => a - b)
  const read = useNcRead(
    sorted.length === 0 ? null : `editor:by-ids:${sorted.join(',')}`,
    async () => {
      const rows = CameraRowsSchema.parse(
        await client.query('deviceManager', 'listAll', { projection: 'slim', deviceIds: sorted }),
      )
      const asked = new Set(sorted)
      return rows
        .filter((row) => asked.has(row.id))
        .map((row): EditorDevice => ({ id: row.id, name: cameraName(row.id, row.name) }))
    },
  )
  return queryOf(read)
}

// ── zones, people ──────────────────────────────────────────────────────────

/** The zones of the chosen cameras, merged. */
export function useZoneRefs(deviceIds: readonly number[]): QueryLike<readonly NcZoneRef[]> {
  const client = useCapClient()
  const ids = [...deviceIds].sort((a, b) => a - b)
  const read = useNcRead(ids.length === 0 ? null : `editor:zones:${ids.join(',')}`, async () =>
    mergeZoneLists(
      await Promise.all(
        ids.map(async (deviceId) =>
          parseZoneList(await client.query('zones', 'listZones', { deviceId })),
        ),
      ),
    ),
  )
  return queryOf(read)
}

/** One list per camera, for the `camera: zone` scope picker. */
export function useCameraZoneLists(
  deviceIds: readonly number[],
  enabled: boolean,
): QueryLike<readonly CameraZoneList[]> {
  const client = useCapClient()
  const ids = [...deviceIds].sort((a, b) => a - b)
  const read = useNcRead(
    enabled && ids.length > 0 ? `editor:zone-lists:${ids.join(',')}` : null,
    async () =>
      Promise.all(
        ids.map(
          async (deviceId): Promise<CameraZoneList> => ({
            deviceId,
            zones: parseZoneList(await client.query('zones', 'listZones', { deviceId })),
          }),
        ),
      ),
  )
  return queryOf(read)
}

/** A camera's zone geometry, for the custom-zone overlay. */
export function useCameraZoneOutlines(
  deviceId: number,
  enabled: boolean,
): QueryLike<readonly ZoneOutline[]> {
  const client = useCapClient()
  const read = useNcRead(enabled ? `editor:zone-outlines:${deviceId}` : null, async () =>
    parseZoneOutlines(await client.query('zones', 'listZones', { deviceId })),
  )
  return queryOf(read)
}

export interface EditorPerson {
  readonly id: string
  readonly name: string
}

/** The saved people of the face gallery (`enabled` false asks nothing). */
export function useIdentities(enabled: boolean): QueryLike<readonly EditorPerson[]> {
  const client = useCapClient()
  const read = useNcRead(enabled ? 'editor:identities' : null, async () =>
    choicesFrom(await client.query('faceGallery', 'listIdentities', {})).map(
      (c): EditorPerson => ({ id: c.id, name: c.name }),
    ),
  )
  return queryOf(read)
}

// ── system pickers (packages, nodes, addon event kinds) ────────────────────

const InstalledPackagesSchema = z.array(z.object({ name: z.string(), version: z.string() }))

export function useAddonPackages(enabled: boolean): QueryLike<readonly NcInstalledPackageLike[]> {
  const client = useCapClient()
  const read = useNcRead(enabled ? 'editor:packages' : null, async () =>
    InstalledPackagesSchema.parse(await client.query('addons', 'listPackages', {})).map(
      (pkg): NcInstalledPackageLike => ({ name: pkg.name, version: pkg.version }),
    ),
  )
  return queryOf(read)
}

/** The kit's client has no `nodes` router: the directory answers failed. */
export function useNodeDirectory(_enabled: boolean): QueryLike<NodeDirectory> {
  return NEVER
}

/** The kit's client has no `nodes` router: the addon event kinds answer failed. */
export function useAddonEventKinds(
  _enabled: boolean,
): QueryLike<readonly ListedAddonEventKindLike[]> {
  return NEVER
}

// ── the notification center: catalogs, preview, targets, session ───────────

/** The condition catalog and its taxonomy (one read, two slices). */
export function useNcConditionCatalogResult(): NcData<
  z.infer<typeof NcConditionCatalogResultSchema>
> {
  const client = useCapClient()
  return useNcRead('editor:condition-catalog', () =>
    callNcAction(client, 'nc.getConditionCatalog', {}, NcConditionCatalogResultSchema),
  )
}

export function useNcConditionCatalog(): QueryLike<readonly NcConditionDescriptor[]> {
  return queryOfSelect(useNcConditionCatalogResult(), (result) => result.catalog)
}

export function useNcConditionTaxonomy(): QueryLike<NcTaxonomy | undefined> {
  const read = useNcConditionCatalogResult()
  const answered = read.data !== undefined
  const slice = queryOfSelect(read, (result) => result.taxonomy)
  // An answered catalog without a taxonomy is an answer (free text), not a pending read.
  return { ...slice, isPending: !answered && read.error === null }
}

/** The raw template catalog (what `hubKeepsSummaryDelivery` reads). */
export function useNcTemplateCatalogResult(): NcData<
  z.infer<typeof NcTemplateCatalogResultSchema>
> {
  const client = useCapClient()
  return useNcRead('editor:template-catalog', () =>
    callNcAction(client, 'nc.getTemplateCatalog', {}, NcTemplateCatalogResultSchema),
  )
}

/** The declared `{{var}}` vocabulary, with the kinds and variables this build restores. */
export function useNcTemplateCatalog(): QueryLike<NcTemplateVarDescriptor[]> {
  return queryOfSelect(useNcTemplateCatalogResult(), selectTemplateCatalog)
}

export function useDebouncedValue<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(handle)
  }, [value, ms])
  return debounced
}

const PREVIEW_DEBOUNCE_MS = 400

export function useNcTemplatePreview(
  context: NcTemplateVarContext,
  template: NcTemplatePreviewInput,
  enabled: boolean,
): QueryLike<NcTemplatePreviewResult> {
  const client = useCapClient()
  const title = useDebouncedValue(template.title, PREVIEW_DEBOUNCE_MS)
  const body = useDebouncedValue(template.body, PREVIEW_DEBOUNCE_MS)
  const hasText = (title?.length ?? 0) > 0 || (body?.length ?? 0) > 0
  const key = enabled && hasText ? `editor:preview:${JSON.stringify([context, title, body])}` : null
  const read = useNcRead(key, () =>
    callNcAction(
      client,
      'nc.previewTemplate',
      { context, template: { title, body } },
      NcTemplatePreviewResultSchema,
    ),
  )
  return queryOf(read)
}

/** The person's own notifiers as the editor's `Target` rows. */
export function useNcTargets(): QueryLike<Target[]> {
  const client = useCapClient()
  const me = useNcMe()
  const userId = me.data?.id
  const read = useNcRead(userId === undefined ? null : `editor:targets:${userId}`, async () => {
    const rows = NcTargetInstanceListSchema.parse(
      await client.query('integrationInstances', 'listInstances', {
        addonId: NOTIFIERS_ADDON_ID,
        mine: true,
      }),
    )
    return ownTargets(rows, userId ?? '').map(
      (row): Target => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        addonId: NOTIFIERS_ADDON_ID,
        enabled: row.enabled !== false,
        config: { ...row.formValues },
      }),
    )
  })
  const slice = queryOf(read)
  return me.error !== null && me.data === undefined
    ? { ...slice, isError: true, isPending: false }
    : slice
}

/** pending | admin | not-admin | unknown, from the hub's own `auth.me` answer. */
export function useAdminVerdict(): AdminVerdict {
  const me = useNcMe()
  return adminVerdictFrom({
    pending: me.loading && me.data === undefined,
    failed: me.error !== null && me.data === undefined,
    isAdmin: me.data === undefined ? undefined : me.data.isAdmin === true,
  })
}

/** The admin's user directory is not a personal-rule read: no rows, answered. */
export function useUsers(_enabled: boolean): QueryLike<readonly never[]> {
  return useMemo(() => ({ ...NEVER, data: [], isError: false }), [])
}

/** The listed actions (rule actions are admin authoring, out of this surface). */
export function useActionsList(_enabled: boolean): QueryLike<undefined> {
  return NEVER
}

/** The rules this person may see, as the editor's viewer rules (the list the draft resolves against). */
export function useNcRuleList(): NcData<readonly NcViewerRule[]> {
  const client = useCapClient()
  return useNcRead(
    'editor:rules',
    async () => (await callNcAction(client, 'nc.listRules', {}, NcListRulesResultSchema)).rules,
  )
}

/** The notifier kinds (descriptors), for the AI word budget a target allows. */
export function useNcTargetKinds(): QueryLike<readonly TargetKind[]> {
  const client = useCapClient()
  const read = useNcRead(
    'editor:target-kinds',
    async () =>
      (
        await callAddonAction(
          client,
          NOTIFIERS_ADDON_ID,
          'nc.listTargetKinds',
          {},
          NcTargetKindsResultSchema,
        )
      ).kinds,
  )
  return queryOf(read)
}

/** Every AI section the caller may see, by rule id. */
export function useNcRuleAiSections(): NcData<ReadonlyMap<string, NcRuleAi>> {
  const client = useCapClient()
  return useNcRead('editor:rule-ai', async () => {
    const result = await callNcAction(client, 'nc.getRuleAi', {}, NcGetRuleAiResultSchema)
    return new Map(result.sections.map((row) => [row.ruleId, row.ai]))
  })
}

/**
 * The vision profiles a rule's AI section may pin. An older hub has no `nc.listAiProfiles`: the read
 * FAILS and the editor says "this hub cannot tell me", never the empty list (D315).
 */
export function useNcAiProfiles(): QueryLike<readonly NcAiProfile[]> {
  const client = useCapClient()
  const read = useNcRead(
    'editor:ai-profiles',
    async () =>
      (await callNcAction(client, 'nc.listAiProfiles', {}, NcListAiProfilesResultSchema)).profiles,
  )
  return queryOf(read)
}

/** Does the hub keep a state summary (D647)? `false` until it says so. */
export function useNcHubKeepsSummary(): boolean {
  const read = useNcTemplateCatalogResult()
  return read.data !== undefined && hubKeepsSummaryDelivery(read.data.vars)
}
