/**
 * The areas of the picture a camera link is limited to (planning#1710). They are the areas drawn
 * on the camera's own page, stored by id: a renamed one keeps working, and a deleted one matches
 * nothing. A link never widens to the whole picture by itself; only a pick of no area says so.
 */
import {
  LINKED_TRIGGER_SOURCES_MAX,
  type LinkedTriggerActionParams,
  type LinkedTriggerSource,
} from '@dominevo/types'

/** The areas a row is limited to. `shared`: the source names other cameras too, whose areas may be among them. */
export interface LinkArea {
  readonly zones: readonly string[]
  readonly shared: boolean
}

export interface NamedArea {
  readonly id: string
  readonly name: string
}

/** The areas by the name they have now, and the ids the camera no longer has. */
export interface AreaView {
  readonly names: readonly string[]
  readonly gone: readonly string[]
}

type DetectionSource = Extract<LinkedTriggerSource, { kind: 'detection' }>

function watches(source: LinkedTriggerSource, deviceId: number): source is DetectionSource {
  return source.kind === 'detection' && source.deviceIds.includes(deviceId)
}

/** What limits one camera among these sources; null: the whole picture counts. */
export function linkAreaOf(
  sources: readonly LinkedTriggerSource[],
  deviceId: number,
): LinkArea | null {
  const own = sources.filter((source) => watches(source, deviceId))
  if (own.length === 0 || own.some((source) => source.zones === undefined)) return null
  return {
    zones: [...new Set(own.flatMap((source) => source.zones ?? []))],
    shared: own.some((source) => source.deviceIds.length > 1),
  }
}

export function areaView(area: LinkArea, zones: readonly NamedArea[]): AreaView {
  const names = zones.filter((z) => area.zones.includes(z.id)).map((z) => z.name)
  const gone = area.zones.filter((id) => !zones.some((z) => z.id === id))
  return { names, gone: area.shared && names.length > 0 ? [] : gone }
}

/** A detection source for one camera, limited to these areas; none is the whole picture. */
function sourceFor(
  source: DetectionSource,
  deviceId: number,
  zones: readonly string[],
): LinkedTriggerSource {
  const { zones: _dropped, ...rest } = source
  return { ...rest, deviceIds: [deviceId], ...(zones.length === 0 ? {} : { zones: [...zones] }) }
}

/**
 * The parameters with camera `from` watched as `to` in exactly these areas. A source of several
 * cameras is split: the others stay as they are. Null when the split does not fit in one link.
 */
export function withCameraAreas(
  params: LinkedTriggerActionParams,
  from: number,
  to: number,
  zones: readonly string[],
): LinkedTriggerActionParams | null {
  const sources = params.sources.flatMap((source): LinkedTriggerSource[] => {
    if (!watches(source, from)) return [source]
    const deviceIds = source.deviceIds.filter((id) => id !== from && id !== to)
    const own = sourceFor(source, to, zones)
    return deviceIds.length === 0 ? [own] : [{ ...source, deviceIds }, own]
  })
  return sources.length > LINKED_TRIGGER_SOURCES_MAX ? null : { ...params, sources }
}

/** The parameters with one camera limited to these areas. */
export function withRowZones(
  params: LinkedTriggerActionParams,
  deviceId: number,
  zones: readonly string[],
): LinkedTriggerActionParams | null {
  return withCameraAreas(params, deviceId, deviceId, zones)
}

/** Whether some camera of the link is limited to an area: only then can the area be empty. */
export function hasAreas(params: LinkedTriggerActionParams): boolean {
  return params.sources.some((s) => s.kind === 'detection' && s.zones !== undefined)
}
