/**
 * The draft SITE, read from the hub through injected ports (#375, #747). The
 * owning addon wires each port to `ctx.api`; nothing here knows a transport.
 * A port that fails answers `undefined`, and the site is then NOT built: a
 * draft written against a half-read site would name a room that does exist as
 * absent (D315).
 */
import { abilitiesOf, abilityIsOn } from '../../../capabilities/ai-abilities.js'
import type { IntegrationInstance } from '../../../capabilities/integration-instances.cap.js'
import type { DraftSite, DraftSiteArea, DraftSiteDevice } from '../draft-types.js'
import type { AiProfileFact } from './ai-availability.js'

export interface SiteDeviceRow {
  readonly id: number
  readonly name: string
  readonly type: string
  readonly role?: string | null
  readonly room: string | null
  readonly areaId?: string | null
  readonly addonId: string
  readonly stableId: string
  readonly disabled: boolean
}

export interface SiteBindingRow {
  readonly deviceId: number
  readonly capNames: readonly string[]
}

export interface SiteZoneRow {
  readonly id: string
  readonly name: string
}

export interface DraftSiteReader {
  readonly clock: () => Promise<Pick<DraftSite, 'timeZone' | 'location'>>
  readonly devices: () => Promise<readonly SiteDeviceRow[]>
  readonly bindings: () => Promise<readonly SiteBindingRow[]>
  readonly rooms: () => Promise<readonly string[]>
  /** The area tree as `{ id, path, parentId }`; absent = a site with no areas read yet. */
  readonly areas?: () => Promise<readonly DraftSiteArea[]>
  readonly zones: (cameraId: number) => Promise<readonly SiteZoneRow[]>
  readonly actions: () => Promise<readonly { readonly id: string; readonly name: string }[]>
}

export interface ReadDraftSite {
  readonly site: DraftSite
  /** Zone NAME -> id (the first camera that names it wins). */
  readonly zoneIds: Readonly<Record<string, string>>
}

const CAMERA_TYPE = 'camera'

export class DraftSiteUnavailableError extends Error {}

export async function readDraftSite(reader: DraftSiteReader): Promise<ReadDraftSite> {
  const [clock, rows, bindings, rooms, actions, areas] = await Promise.all([
    reader.clock(),
    reader.devices(),
    reader.bindings(),
    reader.rooms(),
    reader.actions(),
    reader.areas?.() ?? [],
  ])
  const live = rows.filter((d) => !d.disabled)
  if (live.length === 0)
    throw new DraftSiteUnavailableError('the site has no enabled device to draft against')
  const capsOf = new Map(bindings.map((b) => [b.deviceId, b.capNames] as const))
  const zonesOf = new Map(
    await Promise.all(
      live
        .filter((d) => d.type === CAMERA_TYPE)
        .map(
          async (d) =>
            [d.id, await reader.zones(d.id).catch((): readonly SiteZoneRow[] => [])] as const,
        ),
    ),
  )
  const zoneIds: Record<string, string> = {}
  for (const zones of zonesOf.values()) {
    for (const zone of zones) if (zoneIds[zone.name] === undefined) zoneIds[zone.name] = zone.id
  }
  const devices = live.map((d): DraftSiteDevice => {
    const zones = (zonesOf.get(d.id) ?? []).map((z) => z.name)
    return {
      id: d.id,
      name: d.name,
      type: d.type,
      role: d.role ?? null,
      room: d.room,
      ...(d.areaId === undefined ? {} : { areaId: d.areaId }),
      addonId: d.addonId,
      stableId: d.stableId,
      caps: [...(capsOf.get(d.id) ?? [])],
      ...(zones.length === 0 ? {} : { zones }),
    }
  })
  return {
    site: { ...clock, rooms: [...rooms], areas: [...areas], devices, actions: [...actions] },
    zoneIds,
  }
}

const AI_PROFILE_ADDON_ID = 'ai'

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** The LLM profile facts of the `ai` provider's instances (the one instance model). */
export function llmProfileFactsOf(
  instances: readonly IntegrationInstance[],
): readonly AiProfileFact[] {
  return instances.map((instance) => ({
    enabled: instance.enabled !== false,
    hasModel: text(instance.formValues['model']) !== '',
    supportsVision: abilityIsOn(abilitiesOf(instance.formValues['abilities']), 'pictures'),
  }))
}

/** The addon id whose instances are the LLM profiles. */
export { AI_PROFILE_ADDON_ID }
