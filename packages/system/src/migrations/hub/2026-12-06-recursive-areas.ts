/**
 * Rooms, site zones and location labels become recursive areas (planning#961), once.
 *
 * What an operator had: `rooms` and `zones` records (D1089), a device row carrying `locationId`
 * (or only a legacy `location` label), and the never-migrated legacy maps of the device-manager
 * addon store (`locations`, `locationIcons`, `locationDescriptions`, `siteZones`, `locationZones`).
 * What it gets: ONE `areas` record kind, a device row carrying `areaId`, every reference by id.
 * In this order:
 *
 *   1. the legacy maps are folded into rooms and zones first (a label with no `rooms` record gets
 *      one, minted with `roomIdFromKey`; the icon, the description and the zone are carried);
 *   2. each zone is an area with the SAME id and `parentId: null`;
 *   3. each room is an area with the SAME id and `parentId = zoneId ?? null`; icon, description,
 *      colour and order are kept. A room whose folded name equals a zone's keeps the zone's name
 *      and becomes "<room> (<zone>)"; the note names both ids;
 *   4. a device row with no `areaId` gets `locationId`, or the legacy `location` label resolved by
 *      `entityNameKey` (case and spacing fold away). A label or id that resolves to no area is
 *      named in `errors` and cleared;
 *   5. references: a `{kind:'locations'}` device selector becomes `{kind:'areas'}`, an action
 *      target's `roomId` label becomes `areaId`. A label that resolves to no area becomes the
 *      reserved id `area:unmatched:<label>`, which no area has, so it selects NOTHING (never
 *      widened), and `errors` names it;
 *   6. the `rooms` and `zones` records and the legacy map rows are deleted.
 *
 * Idempotent: a second run finds no room, no zone, no legacy row, no device without an area and no
 * label selector, and writes nothing. The `areas` kind row is created here when the device
 * manager has not declared it yet (the hub migrates BEFORE any addon boots), with the exact
 * declaration and hash the engine would write, so the later declaration reads "unchanged".
 */
import {
  AreaBodySchema,
  declarationsOf,
  entityNameKey,
  ROOM_NAME_MAX_LENGTH,
  RoomBodySchema,
  roomIdFromKey,
  zoneIdFromKey,
  ZoneBodySchema,
  type AreaBody,
  type MigrationMeta,
} from '@dominevo/types'
import { deviceManagerRecordKinds } from '../../builtins/device-manager/record-kinds.js'
import { DEVICE_ROWS_COLLECTION } from '../../builtins/device-manager/device-row-store.js'
import type {
  HubSqlMigration,
  MigrationDatabase,
  MigrationNote,
} from '../../builtins/sqlite-storage/migrations/migration-types.js'
import { declarationHash } from '../../builtins/sqlite-storage/records/records-catalog.js'

export const RECURSIVE_AREAS_MIGRATION_ID = 'hub/2026-12-06-recursive-areas'

const META: MigrationMeta = {
  id: RECURSIVE_AREAS_MIGRATION_ID,
  owner: 'hub',
  level: 'hub-store',
  seq: 16,
  dependsOn: [],
  store: 'settings',
  scope: 'cluster',
  onFailure: 'tolerate',
  bodyKind: 'sql',
  description: 'Rooms, site zones and location labels become recursive areas',
  fixtureMark: 'marker',
}

const OWNER = 'device-manager'
const ADDON_SETTINGS_TABLE = 'addon-settings'
const LEGACY_KEYS = [
  'locations',
  'locationIcons',
  'locationDescriptions',
  'siteZones',
  'locationZones',
] as const
/** The prefix of a reference that resolves to no area: no area id ever starts with it. */
export const UNMATCHED_AREA_PREFIX = 'area:unmatched:'

type JsonObject = Record<string, unknown>

function isRecord(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim().length > 0 ? v : undefined
}

function tableExists(db: MigrationDatabase, name: string): boolean {
  return (
    db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?').get('table', name) !==
    undefined
  )
}

function kindIdOf(db: MigrationDatabase, kind: string): number | undefined {
  const found = db
    .prepare('SELECT kind_id FROM _record_kinds WHERE owner = ? AND kind = ?')
    .get(OWNER, kind)
  const kindId = isRecord(found) ? found['kind_id'] : undefined
  return typeof kindId === 'number' ? kindId : undefined
}

interface StoredRecord {
  readonly rid: number
  readonly id: string
  readonly body: JsonObject
}

function recordsOf(db: MigrationDatabase, kindId: number | undefined): readonly StoredRecord[] {
  if (kindId === undefined) return []
  const out: StoredRecord[] = []
  for (const row of db
    .prepare('SELECT rid, id, json(data) AS body FROM records WHERE kind_id = ? ORDER BY rid')
    .all(kindId)) {
    if (!isRecord(row) || typeof row['body'] !== 'string' || typeof row['rid'] !== 'number') {
      continue
    }
    const body: unknown = JSON.parse(row['body'])
    if (isRecord(body)) out.push({ rid: row['rid'], id: String(row['id']), body })
  }
  return out
}

/** One legacy addon-store key of the device manager, or `undefined` when never written. */
function legacyValue(db: MigrationDatabase, key: string): unknown {
  const row = db
    .prepare(`SELECT data FROM "${ADDON_SETTINGS_TABLE}" WHERE id = ?`)
    .get(`${OWNER}.${key}`)
  if (!isRecord(row) || typeof row['data'] !== 'string') return undefined
  const wrapper: unknown = JSON.parse(row['data'])
  return isRecord(wrapper) ? wrapper['value'] : undefined
}

function stringMap(v: unknown): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  if (!isRecord(v)) return out
  for (const [k, value] of Object.entries(v)) {
    const text = str(value)
    if (text !== undefined) out.set(k, text)
  }
  return out
}

interface PlannedArea {
  readonly id: string
  readonly body: AreaBody
}

interface ZoneDraft {
  readonly id: string
  readonly name: string
  readonly icon?: string
  /** The record to delete once converted; absent for a zone that only existed in the legacy map. */
  readonly rid?: number
}

interface RoomDraft {
  readonly id: string
  readonly name: string
  readonly icon?: string
  readonly description?: string
  readonly zoneId?: string
  readonly colour?: string
  readonly order?: number
  readonly rid?: number
}

interface Conversion {
  readonly areas: readonly PlannedArea[]
  /** Folded room name (as it was) -> the area that room became. */
  readonly roomIndex: ReadonlyMap<string, string>
  readonly notes: readonly string[]
  readonly errors: readonly string[]
  readonly roomRids: readonly number[]
  readonly zoneRids: readonly number[]
  /** Room ids that stay as records (unreadable or not a valid area): nothing may be pointed away from them. */
  readonly heldIds: ReadonlySet<string>
  /** Folded names of rooms that could not become an area: a device label naming one is left alone. */
  readonly heldKeys: ReadonlySet<string>
  /** True when a zone or room was dropped: the legacy maps may still be its only copy. */
  readonly dropped: boolean
}

function readZones(
  db: MigrationDatabase,
  errors: string[],
): { zones: ZoneDraft[]; rids: number[] } {
  const zones: ZoneDraft[] = []
  const rids: number[] = []
  for (const record of recordsOf(db, kindIdOf(db, 'zones'))) {
    const parsed = ZoneBodySchema.safeParse(record.body)
    if (!parsed.success) {
      errors.push(`zone ${record.id}: unreadable record, left in place`)
      continue
    }
    zones.push({ id: record.id, name: parsed.data.name, icon: parsed.data.icon, rid: record.rid })
    rids.push(record.rid)
  }
  return { zones, rids }
}

function readRooms(
  db: MigrationDatabase,
  errors: string[],
  held: Set<string>,
): { rooms: RoomDraft[]; rids: number[] } {
  const rooms: RoomDraft[] = []
  const rids: number[] = []
  for (const record of recordsOf(db, kindIdOf(db, 'rooms'))) {
    const parsed = RoomBodySchema.safeParse(record.body)
    if (!parsed.success) {
      errors.push(`room ${record.id}: unreadable record, left in place`)
      held.add(record.id)
      continue
    }
    rooms.push({ id: record.id, ...parsed.data, rid: record.rid })
    rids.push(record.rid)
  }
  return { rooms, rids }
}

/** Step 1: the legacy maps become zone and room drafts that no record covers yet. */
function foldLegacyMaps(
  db: MigrationDatabase,
  zones: ZoneDraft[],
  rooms: RoomDraft[],
  notes: string[],
): void {
  if (!tableExists(db, ADDON_SETTINGS_TABLE)) return
  const siteZones = legacyValue(db, 'siteZones')
  const zoneIdOfKey = new Map<string, string>()
  for (const zone of zones) zoneIdOfKey.set(entityNameKey(zone.name), zone.id)
  if (isRecord(siteZones)) {
    for (const [key, value] of Object.entries(siteZones)) {
      const label = isRecord(value) ? str(value['label']) : undefined
      if (label === undefined || zoneIdOfKey.has(entityNameKey(label))) continue
      const id = zoneIdFromKey(key)
      const icon = isRecord(value) ? str(value['icon']) : undefined
      zones.push({ id, name: label.trim(), icon })
      zoneIdOfKey.set(entityNameKey(label), id)
      notes.push(`zone "${label.trim()}" (${id}): created from the legacy site-zone map`)
    }
  }
  const icons = stringMap(legacyValue(db, 'locationIcons'))
  const descriptions = stringMap(legacyValue(db, 'locationDescriptions'))
  const zoneOfLocation = stringMap(legacyValue(db, 'locationZones'))
  const registered = legacyValue(db, 'locations')
  const labels = new Map<string, string>()
  if (Array.isArray(registered)) {
    for (const l of registered) {
      const label = str(l)
      if (label !== undefined) labels.set(entityNameKey(label), label.trim())
    }
  }
  for (const key of [...icons.keys(), ...descriptions.keys(), ...zoneOfLocation.keys()]) {
    if (!labels.has(entityNameKey(key))) labels.set(entityNameKey(key), key.trim())
  }
  const known = new Set(rooms.map((r) => entityNameKey(r.name)))
  for (const [key, label] of labels) {
    if (known.has(key)) continue
    const zoneId = zoneIdOfKey.get(entityNameKey(zoneOfLocation.get(key) ?? ''))
    const id = roomIdFromKey(label)
    rooms.push({
      id,
      name: label,
      icon: icons.get(key),
      description: descriptions.get(key),
      zoneId,
    })
    notes.push(`room "${label}" (${id}): created from the legacy location maps`)
  }
}

/** A room name that no other area has: the zone's name goes in brackets, then a counter. */
function freeName(room: string, zone: string, used: ReadonlySet<string>): string {
  const suffix = ` (${zone})`
  const base = `${room.slice(0, Math.max(1, ROOM_NAME_MAX_LENGTH - suffix.length))}${suffix}`
  let candidate = base
  for (let n = 2; used.has(entityNameKey(candidate)); n += 1) {
    const tail = ` ${n}`
    candidate = `${base.slice(0, ROOM_NAME_MAX_LENGTH - tail.length)}${tail}`
  }
  return candidate
}

/** A zone or room as stored before areas: its icon and colour are free strings. */
type LegacyAreaBody = Omit<AreaBody, 'icon' | 'colour'> & {
  readonly icon?: string
  readonly colour?: string
}

/** Parse a legacy body; an icon or colour the area vocabulary rejects is dropped, never the area. */
function validBody(body: LegacyAreaBody): AreaBody | null {
  const parsed = AreaBodySchema.safeParse(body)
  if (parsed.success) return parsed.data
  const noIcon = AreaBodySchema.safeParse({ ...body, icon: undefined })
  if (noIcon.success) return noIcon.data
  const bare = AreaBodySchema.safeParse({ ...body, icon: undefined, colour: undefined })
  return bare.success ? bare.data : null
}

function convert(
  db: MigrationDatabase,
  existingNames: ReadonlySet<string>,
  existingIds: ReadonlySet<string>,
): Conversion {
  const notes: string[] = []
  const errors: string[] = []
  const readZ = readZones(db, errors)
  const heldIds = new Set<string>()
  const heldKeys = new Set<string>()
  const droppedIds = new Set<string>()
  const readR = readRooms(db, errors, heldIds)
  foldLegacyMaps(db, readZ.zones, readR.rooms, notes)
  const used = new Set(existingNames)
  const areas: PlannedArea[] = []
  const zoneName = new Map<string, string>()
  for (const zone of readZ.zones) zoneName.set(entityNameKey(zone.name), zone.name)
  const roomIndex = new Map<string, string>()
  const place = (id: string, label: string, body: LegacyAreaBody): boolean => {
    const valid = validBody(body)
    if (valid === null) {
      errors.push(`${label} (${id}): not a valid area, left in place`)
      droppedIds.add(id)
      return false
    }
    if (valid.icon !== body.icon) errors.push(`${label} (${id}): icon "${body.icon}" dropped`)
    if (valid.colour !== body.colour)
      errors.push(`${label} (${id}): colour "${body.colour}" dropped`)
    used.add(entityNameKey(valid.name))
    areas.push({ id, body: valid })
    notes.push(`${label} (${id}) -> area "${valid.name}" under ${valid.parentId ?? 'the root'}`)
    return true
  }
  const zoneIds = new Set<string>()
  for (const zone of readZ.zones) {
    if (
      existingIds.has(zone.id) ||
      place(zone.id, 'zone', { name: zone.name, icon: zone.icon, parentId: null })
    ) {
      zoneIds.add(zone.id)
    }
  }
  for (const room of readR.rooms) {
    if (existingIds.has(room.id)) continue
    const key = entityNameKey(room.name)
    const sameAsZone = zoneName.get(key)
    const name = sameAsZone === undefined ? room.name : freeName(room.name, sameAsZone, used)
    if (sameAsZone !== undefined) {
      const zoneId = readZ.zones.find((z) => entityNameKey(z.name) === key)?.id
      notes.push(
        `room ${room.id} "${room.name}" shares its name with zone ${zoneId}: renamed "${name}"`,
      )
    }
    const parentId = room.zoneId !== undefined && zoneIds.has(room.zoneId) ? room.zoneId : null
    if (room.zoneId !== undefined && parentId === null) {
      errors.push(`room ${room.id} "${room.name}": zone ${room.zoneId} has no record, now a root`)
    }
    const placed = place(room.id, 'room', {
      name,
      icon: room.icon,
      description: room.description,
      colour: room.colour,
      order: room.order,
      parentId,
    })
    if (placed) roomIndex.set(key, room.id)
    else {
      heldIds.add(room.id)
      heldKeys.add(key)
    }
  }
  const kept = (drafts: readonly { id: string; rid?: number }[]): number[] =>
    drafts.flatMap((d) => (d.rid === undefined || droppedIds.has(d.id) ? [] : [d.rid]))
  return {
    areas,
    roomIndex,
    notes,
    errors,
    roomRids: kept(readR.rooms),
    zoneRids: kept(readZ.zones),
    heldIds,
    heldKeys,
    dropped: droppedIds.size > 0,
  }
}

/** Declares the `areas` kind the way the engine would, so the boot declaration reads unchanged. */
function ensureAreasKind(db: MigrationDatabase): number {
  const declaration = declarationsOf(deviceManagerRecordKinds)['areas']
  if (declaration === undefined) throw new Error('recursive areas: the areas kind is not defined')
  db.prepare(
    `INSERT OR IGNORE INTO _record_kinds(owner, kind, database, manifest_hash, declaration, state)
     VALUES (?, ?, ?, ?, ?, 'declared')`,
  ).run(
    OWNER,
    'areas',
    declaration.database,
    declarationHash(declaration),
    JSON.stringify(declaration),
  )
  const kindId = kindIdOf(db, 'areas')
  if (kindId === undefined) throw new Error('recursive areas: the areas kind row is missing')
  return kindId
}

interface AreaIndex {
  readonly ids: ReadonlySet<string>
  /** Folded label -> area id: rooms as they were named, then every other area by name. */
  readonly byLabel: ReadonlyMap<string, string>
  /** Room ids and folded names that did NOT become an area: a pointer to one stays as it is. */
  readonly heldIds: ReadonlySet<string>
  readonly heldKeys: ReadonlySet<string>
}

function areaIndexOf(
  existing: readonly StoredRecord[],
  planned: readonly PlannedArea[],
  roomIndex: ReadonlyMap<string, string>,
  heldIds: ReadonlySet<string>,
  heldKeys: ReadonlySet<string>,
): AreaIndex {
  const ids = new Set<string>([...existing.map((a) => a.id), ...planned.map((a) => a.id)])
  const byLabel = new Map<string, string>()
  for (const a of existing) {
    const name = str(a.body['name'])
    if (name !== undefined) byLabel.set(entityNameKey(name), a.id)
  }
  for (const a of planned) byLabel.set(entityNameKey(a.body.name), a.id)
  for (const [key, id] of roomIndex) byLabel.set(key, id)
  return { ids, byLabel, heldIds, heldKeys }
}

interface DeviceColumns {
  readonly hasLocation: boolean
  readonly hasLocationId: boolean
}

function deviceColumns(db: MigrationDatabase): DeviceColumns | null {
  if (!tableExists(db, DEVICE_ROWS_COLLECTION)) return null
  const names = new Set<string>()
  for (const col of db.prepare(`PRAGMA table_info("${DEVICE_ROWS_COLLECTION}")`).all()) {
    if (isRecord(col) && typeof col['name'] === 'string') names.add(col['name'])
  }
  if (!names.has('areaId')) {
    db.exec(`ALTER TABLE "${DEVICE_ROWS_COLLECTION}" ADD COLUMN "areaId" TEXT`)
  }
  return { hasLocation: names.has('location'), hasLocationId: names.has('locationId') }
}

/** Step 4: every device row without an area gets the one its room or label named. */
function assignDevices(
  db: MigrationDatabase,
  index: AreaIndex,
  notes: string[],
  errors: string[],
): void {
  const columns = deviceColumns(db)
  if (columns === null || (!columns.hasLocation && !columns.hasLocationId)) return
  const select = [
    'id',
    'deviceId',
    columns.hasLocationId ? 'locationId' : 'NULL AS locationId',
    columns.hasLocation ? 'location' : 'NULL AS location',
  ].join(', ')
  const rows = db
    .prepare(`SELECT ${select} FROM "${DEVICE_ROWS_COLLECTION}" WHERE areaId IS NULL`)
    .all()
  const assign = db.prepare(`UPDATE "${DEVICE_ROWS_COLLECTION}" SET areaId = ? WHERE id = ?`)
  const clear = db.prepare(
    `UPDATE "${DEVICE_ROWS_COLLECTION}" SET ${[
      columns.hasLocationId ? 'locationId = NULL' : '',
      columns.hasLocation ? 'location = NULL' : '',
    ]
      .filter((s) => s.length > 0)
      .join(', ')} WHERE id = ?`,
  )
  for (const row of rows) {
    if (!isRecord(row)) continue
    const locationId = str(row['locationId'])
    const label = str(row['location'])
    if (locationId === undefined && label === undefined) continue
    const id = String(row['id'])
    const heldBy =
      locationId !== undefined && index.heldIds.has(locationId)
        ? `room ${locationId}`
        : label !== undefined &&
            index.heldKeys.has(entityNameKey(label)) &&
            !index.ids.has(locationId ?? '')
          ? `label "${label}"`
          : undefined
    if (heldBy !== undefined) {
      errors.push(`device ${id}: ${heldBy} could not become an area, pointer left untouched`)
      continue
    }
    const byId = locationId !== undefined && index.ids.has(locationId) ? locationId : undefined
    const byLabel = label === undefined ? undefined : index.byLabel.get(entityNameKey(label))
    const target = byId ?? byLabel
    if (target !== undefined) {
      assign.run(target, id)
      notes.push(
        `device ${id}: area ${target} (from ${byId === undefined ? `label "${label}"` : 'its room'})`,
      )
    } else {
      clear.run(id)
      errors.push(
        `device ${id}: ${locationId !== undefined ? `room ${locationId}` : `label "${label}"`} matches no area, left unassigned`,
      )
    }
  }
}

interface RefContext {
  readonly index: AreaIndex
  readonly where: string
  readonly errors: string[]
}

function resolveLabel(label: string, ctx: RefContext): string {
  if (ctx.index.ids.has(label)) return label
  const found = ctx.index.byLabel.get(entityNameKey(label))
  if (found !== undefined) return found
  const unmatched = `${UNMATCHED_AREA_PREFIX}${label}`
  ctx.errors.push(
    `${ctx.where}: "${label}" matches no area, kept as ${unmatched} (selects nothing)`,
  )
  return unmatched
}

/** Rewrites label references under `node`; the SAME reference comes back when nothing changed. */
function rewriteRefs(node: unknown, ctx: RefContext): unknown {
  if (Array.isArray(node)) {
    const next = node.map((item) => rewriteRefs(item, ctx))
    return next.some((item, i) => item !== node[i]) ? next : node
  }
  if (!isRecord(node)) return node
  if (node['kind'] === 'locations' && Array.isArray(node['locations'])) {
    const labels = node['locations'].filter((l): l is string => typeof l === 'string')
    const { locations: _gone, ...rest } = node
    return { ...rest, kind: 'areas', areas: [...new Set(labels.map((l) => resolveLabel(l, ctx)))] }
  }
  if (node['kind'] === 'domain' && typeof node['roomId'] === 'string') {
    const { roomId, ...rest } = node
    return typeof rest['areaId'] === 'string'
      ? rest
      : { ...rest, areaId: resolveLabel(String(roomId), ctx) }
  }
  let changed = false
  const out: JsonObject = {}
  for (const [key, value] of Object.entries(node)) {
    const next = rewriteRefs(value, ctx)
    if (next !== value) changed = true
    out[key] = next
  }
  return changed ? out : node
}

/** Step 5: every record that names a room by label (a device selector, an action target). */
function rewriteReferences(
  db: MigrationDatabase,
  index: AreaIndex,
  notes: string[],
  errors: string[],
): void {
  const write = db.prepare(
    'UPDATE records SET data = jsonb(?), rev = rev + 1, updated_at = ? WHERE rid = ?',
  )
  const now = Date.now()
  const rows = db
    .prepare(
      `SELECT r.rid AS rid, r.id AS id, k.owner AS owner, k.kind AS kind, json(r.data) AS body
       FROM records r JOIN _record_kinds k ON k.kind_id = r.kind_id
       WHERE instr(json(r.data), '"locations"') > 0 OR instr(json(r.data), '"roomId"') > 0
       ORDER BY r.rid`,
    )
    .all()
  for (const row of rows) {
    if (!isRecord(row) || typeof row['body'] !== 'string' || typeof row['rid'] !== 'number') {
      continue
    }
    const body: unknown = JSON.parse(row['body'])
    const where = `${String(row['owner'])}/${String(row['kind'])}/${String(row['id'])}`
    const next = rewriteRefs(body, { index, where, errors })
    if (next === body) continue
    write.run(JSON.stringify(next), now, row['rid'])
    notes.push(`${where}: room labels rewritten to area ids`)
  }
}

export function migrateRecursiveAreas(db: MigrationDatabase): MigrationNote | undefined {
  if (!tableExists(db, 'records') || !tableExists(db, '_record_kinds')) return undefined
  const existing = recordsOf(db, kindIdOf(db, 'areas'))
  const existingIds = new Set(existing.map((a) => a.id))
  const existingNames = new Set(
    existing.flatMap((a) =>
      str(a.body['name']) === undefined ? [] : [entityNameKey(String(a.body['name']))],
    ),
  )
  const conversion = convert(db, existingNames, existingIds)
  const index = areaIndexOf(
    existing,
    conversion.areas,
    conversion.roomIndex,
    conversion.heldIds,
    conversion.heldKeys,
  )

  const areasKind = conversion.areas.length > 0 ? ensureAreasKind(db) : undefined
  if (areasKind !== undefined) {
    const put = db.prepare(
      'INSERT OR IGNORE INTO records(kind_id, id, updated_at, data) VALUES (?, ?, ?, jsonb(?))',
    )
    const now = Date.now()
    for (const area of conversion.areas) {
      put.run(areasKind, area.id, now, JSON.stringify(area.body))
    }
  }

  const deviceNotes: string[] = []
  const deviceErrors: string[] = []
  assignDevices(db, index, deviceNotes, deviceErrors)
  const refNotes: string[] = []
  const refErrors: string[] = []
  rewriteReferences(db, index, refNotes, refErrors)

  const del = db.prepare('DELETE FROM records WHERE rid = ?')
  for (const rid of [...conversion.roomRids, ...conversion.zoneRids]) del.run(rid)
  let legacyRows = 0
  const keptNotes: string[] = []
  if (conversion.dropped) {
    keptNotes.push('legacy location maps kept: a room or zone could not become an area')
  } else if (tableExists(db, ADDON_SETTINGS_TABLE)) {
    const drop = db.prepare(`DELETE FROM "${ADDON_SETTINGS_TABLE}" WHERE id = ?`)
    for (const key of LEGACY_KEYS) legacyRows += Number(drop.run(`${OWNER}.${key}`).changes)
  }

  const errors = [...conversion.errors, ...keptNotes, ...deviceErrors, ...refErrors]
  const touched =
    conversion.areas.length +
    conversion.roomRids.length +
    conversion.zoneRids.length +
    legacyRows +
    deviceNotes.length +
    deviceErrors.length +
    refNotes.length
  if (touched === 0) return undefined
  return {
    areas: conversion.notes,
    devices: deviceNotes,
    references: refNotes,
    legacyMapRowsDropped: legacyRows,
    errors,
    warning: [],
  }
}

export const RECURSIVE_AREAS_MIGRATION: HubSqlMigration = {
  meta: META,
  run: (db) => migrateRecursiveAreas(db),
}
