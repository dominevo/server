/**
 * groups-model — the Groups tab's pure half (planning#1426, #1259): which groups the person sees, which of them
 * they MANAGE (read from what the hub served, never guessed), the mute choices of this phone, the look, the
 * member list a write keeps, and how this phone is found among the person's devices. No React, no host module.
 */
import { z } from 'zod'
import type { NotificationGlyph } from '@dominevo/types'
import { isArtifactId } from './nc-artifact-thumb.js'

/** A group's row, as far as this tab reads it (`group-rows`). */
export const GroupInstanceSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  /** Served by `notificationGroups.listOwn`: the person's own, changed through the same door. */
  own: z.boolean().default(false),
  allows: z.object({ edit: z.boolean(), delete: z.boolean() }).optional(),
  formValues: z.record(z.string(), z.unknown()),
})
export type GroupInstance = z.infer<typeof GroupInstanceSchema>

/** `personalDeviceApp.listMyGroups`: what this phone mutes. */
export const MuteScopeSchema = z.object({
  scopeId: z.string().min(1),
  kind: z.enum(['group', 'category']),
  name: z.string(),
  face: z
    .object({ glyph: z.string().optional(), color: z.string().optional() })
    .passthrough()
    .optional(),
  muted: z.boolean(),
  mutedUntil: z.number().nullable(),
})
export type MuteScope = z.infer<typeof MuteScopeSchema>

export const MuteResultSchema = z.object({ muted: z.boolean(), mutedUntil: z.number().nullable() })

export const PersonalDeviceRowSchema = z.object({
  deviceId: z.number().int().positive(),
  name: z.string(),
})
export type PersonalDeviceRow = z.infer<typeof PersonalDeviceRowSchema>

// ── The look ────────────────────────────────────────────────────────────────

export const GROUP_GLYPHS: readonly NotificationGlyph[] = [
  'bell',
  'shield',
  'gear',
  'alarm',
  'home',
  'camera',
  'door',
  'package',
  'car',
  'flame',
  'droplet',
  'thermometer',
  'users',
  'star',
  'megaphone',
]

/** The viewer's icon of each glyph (an unknown name draws the neutral glyph). */
export const GLYPH_ICONS: Readonly<Record<NotificationGlyph, string>> = {
  bell: 'bell',
  shield: 'shield',
  gear: 'settings',
  alarm: 'siren',
  home: 'home',
  camera: 'camera',
  door: 'door-open',
  package: 'package',
  car: 'car',
  flame: 'flame',
  droplet: 'droplet',
  thermometer: 'thermometer',
  users: 'users',
  star: 'star',
  megaphone: 'megaphone',
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

export interface GroupLook {
  readonly glyph: NotificationGlyph | null
  /** `#RRGGBB` the group chose; `null` = the viewer's primary. */
  readonly color: string | null
  /** The artifact of the group's image, drawn in place of the glyph; `null` when it has none. */
  readonly imageId: string | null
}

function isGlyph(value: unknown): value is NotificationGlyph {
  return GROUP_GLYPHS.some((g) => g === value)
}

/** Above this relative luminance white cannot be read on a colour. */
const LIGHT = 0.4

/** Whether a stored colour is so light that the glyph on it must be dark. */
export function isLightColor(hex: string): boolean {
  const part = (at: number): number => {
    const v = Number.parseInt(hex.slice(at, at + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5) > LIGHT
}

const LookImageSchema = z.object({ artifactId: z.string().refine(isArtifactId) })

/** The look in a group's stored values, or in the `face` the hub lists for a phone (the same three fields). */
export function lookOf(config: Readonly<Record<string, unknown>>): GroupLook {
  const glyph = config['glyph']
  const color = config['color']
  const image = LookImageSchema.safeParse(config['image'])
  return {
    glyph: isGlyph(glyph) ? glyph : null,
    color: typeof color === 'string' && HEX_COLOR.test(color) ? color : null,
    imageId: image.success ? image.data.artifactId : null,
  }
}

const OriginalSchema = z.object({
  original: z.object({
    artifactId: z.string().refine(isArtifactId),
    crop: z.object({ x: z.number(), y: z.number(), size: z.number() }),
  }),
})
/** The whole picture a group's face was cut from, and the square that was cut; `null` without one. */
export type GroupOriginal = z.infer<typeof OriginalSchema>['original']
export function originalOf(config: Readonly<Record<string, unknown>>): GroupOriginal | null {
  const parsed = OriginalSchema.safeParse(config['image'])
  return parsed.success ? parsed.data.original : null
}

/** Whether a group has a code for outside senders; `null` when the hub did not say (an older one never does). */
export function hasCodeOf(config: Readonly<Record<string, unknown>>): boolean | null {
  const has = config['hasMagicCode']
  return typeof has === 'boolean' ? has : null
}

/** Colours the look picker offers: the viewer's own tokens, restricted to the one form a group stores (`#RRGGBB`), each once. */
export function storableColors(
  candidates: readonly { readonly id: string; readonly color: string }[],
): readonly {
  readonly id: string
  readonly color: string
}[] {
  // Two tokens can resolve to one colour in the kit (an info blue and a category blue): offer it once, under the first
  // token. A stored value is the hex itself, so a group that wears the dropped token's colour still reads as chosen.
  const seen = new Set<string>()
  return candidates.filter((c) => {
    const hex = c.color.toLowerCase()
    if (!HEX_COLOR.test(c.color) || seen.has(hex)) return false
    seen.add(hex)
    return true
  })
}

// ── Who is in which group, who manages it ───────────────────────────────────

export interface GroupMembership {
  readonly groupId: string
  readonly name: string
  readonly unread: number
}

export interface GroupRow {
  readonly id: string
  readonly name: string
  readonly look: GroupLook
  /** The person belongs to it (the hub's membership list). */
  readonly member: boolean
  /** The hub served the row to this person AND did not mark editing as refused. */
  readonly manage: boolean
  /** The person owns it: "My groups"; every other row is a house group. */
  readonly personal: boolean
  readonly unread: number | null
  readonly mute: MuteScope | null
}

export interface GroupLists {
  readonly mine: readonly GroupRow[]
  readonly house: readonly GroupRow[]
}

/** The hub's own verdict: a served row whose `allows.edit` is not `false`. A group that was not served is not manageable. */
export function canManage(instance: GroupInstance | undefined): boolean {
  return instance !== undefined && instance.allows?.edit !== false
}

export function canDelete(instance: GroupInstance | undefined): boolean {
  return instance !== undefined && instance.allows?.delete !== false
}

export function buildGroupLists(input: {
  readonly memberships: readonly GroupMembership[]
  readonly instances: readonly GroupInstance[]
  readonly mutes: readonly MuteScope[]
  /** The looks of the groups whose row the hub does not serve this person (`group-looks`). */
  readonly faces: ReadonlyMap<string, GroupLook>
  readonly userId: string
  /** The unread counts are not known (the read failed): rows show no number. */
  readonly unreadKnown: boolean
}): GroupLists {
  const byId = new Map(input.instances.map((i) => [i.id, i]))
  const member = new Map(input.memberships.map((m) => [m.groupId, m]))
  const ids = [
    ...new Set([...input.memberships.map((m) => m.groupId), ...input.instances.map((i) => i.id)]),
  ]
  const rows = ids.map((id): GroupRow => {
    const instance = byId.get(id)
    const membership = member.get(id)
    const mute = input.mutes.find((m) => m.kind === 'group' && m.scopeId === id) ?? null
    return {
      id,
      name: instance?.name ?? membership?.name ?? mute?.name ?? id,
      look:
        instance === undefined ? (input.faces.get(id) ?? lookOf({})) : lookOf(instance.formValues),
      member: membership !== undefined,
      manage: canManage(instance),
      personal: instance?.own === true || instance?.formValues['ownerUserId'] === input.userId,
      unread: input.unreadKnown && membership !== undefined ? membership.unread : null,
      mute,
    }
  })
  const byName = (a: GroupRow, b: GroupRow): number => a.name.localeCompare(b.name)
  return {
    mine: rows.filter((r) => r.personal).sort(byName),
    house: rows.filter((r) => !r.personal).sort(byName),
  }
}

// ── Mute on this phone ──────────────────────────────────────────────────────

export type MuteChoice = 'off' | '1h' | '8h' | 'tomorrow' | 'forever'
export const MUTE_CHOICES: readonly MuteChoice[] = ['off', '1h', '8h', 'tomorrow', 'forever']
const HOUR_MS = 3_600_000
/** "Tomorrow" ends at 08:00 of the next local day. */
const TOMORROW_HOUR = 8

export type MuteInputWire =
  | { readonly mode: 'off' }
  | { readonly mode: 'forever' }
  | { readonly mode: 'until'; readonly until: number }

export function muteInputFor(choice: MuteChoice, now: number): MuteInputWire {
  switch (choice) {
    case 'off':
      return { mode: 'off' }
    case 'forever':
      return { mode: 'forever' }
    case '1h':
      return { mode: 'until', until: now + HOUR_MS }
    case '8h':
      return { mode: 'until', until: now + 8 * HOUR_MS }
    case 'tomorrow': {
      const d = new Date(now)
      return {
        mode: 'until',
        until: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, TOMORROW_HOUR).getTime(),
      }
    }
  }
}

/** The choice a stored mute reads as; `null` when it is a timed mute none of the segments names. */
export function currentMuteChoice(
  mute: Pick<MuteScope, 'muted' | 'mutedUntil'>,
  now: number,
): MuteChoice | null {
  if (!mute.muted) return 'off'
  if (mute.mutedUntil === null) return 'forever'
  if (mute.mutedUntil <= now) return 'off'
  const left = mute.mutedUntil - now
  if (left <= HOUR_MS) return '1h'
  if (left <= 8 * HOUR_MS) return '8h'
  return left <= 24 * HOUR_MS + 8 * HOUR_MS ? 'tomorrow' : null
}

// ── This phone, among the person's devices ──────────────────────────────────

/**
 * Where this phone stands among the person's devices. `found` is the one case the mute is offered; every other
 * state says why not. `failed` is a read that did not answer: never "not muted" with a live control (D315).
 */
export type PhoneState =
  | { readonly kind: 'found'; readonly deviceId: number }
  | { readonly kind: 'none'; readonly name: string | null }
  | { readonly kind: 'ambiguous'; readonly name: string }
  | { readonly kind: 'failed' }

/**
 * The kit tells the app only this phone's NAME, not its device id (a gap), so the phone is the one device
 * of the person that carries exactly that name. Zero or several matches: unknown, and the mute says which.
 */
export function phoneOf(
  devices: readonly PersonalDeviceRow[],
  deviceName: string | null,
): PhoneState {
  if (deviceName === null) return { kind: 'none', name: null }
  const same = devices.filter((d) => d.name === deviceName)
  const first = same[0]
  if (first === undefined) return { kind: 'none', name: deviceName }
  return same.length === 1
    ? { kind: 'found', deviceId: first.deviceId }
    : { kind: 'ambiguous', name: deviceName }
}

// ── Members a write keeps ───────────────────────────────────────────────────

/** The target id of a phone's app target in a group's `members` (`dominevo-app-<deviceId>`). */
export function appTargetIdOf(deviceId: number): string {
  return `dominevo-app-${deviceId}`
}

const MemberRowSchema = z.object({ targetId: z.string() })
const MemberRowsSchema = z.array(z.unknown())

function memberRows(config: Readonly<Record<string, unknown>>): readonly unknown[] {
  const parsed = MemberRowsSchema.safeParse(config['members'])
  return parsed.success ? parsed.data : []
}

function targetIdOf(row: unknown): string | null {
  const parsed = MemberRowSchema.safeParse(row)
  return parsed.success ? parsed.data.targetId : null
}

export function memberTargetIds(config: Readonly<Record<string, unknown>>): readonly string[] {
  return memberRows(config).flatMap((row) => {
    const id = targetIdOf(row)
    return id === null ? [] : [id]
  })
}

/**
 * The members after adding or removing one device. Every OTHER row is kept as stored, whole (its policy included),
 * so a write by the person never rewrites what a manager set for another member.
 */
export function membersWithDevice(
  config: Readonly<Record<string, unknown>>,
  deviceId: number,
  on: boolean,
): readonly unknown[] {
  const rows = memberRows(config)
  const targetId = appTargetIdOf(deviceId)
  const has = memberTargetIds(config).includes(targetId)
  if (on) return has ? rows : [...rows, { targetId }]
  return rows.filter((row) => targetIdOf(row) !== targetId)
}

// ── The form ────────────────────────────────────────────────────────────────

export const GROUP_NAME_MAX = 60

export function groupNameProblem(name: string): 'empty' | 'long' | null {
  const trimmed = name.trim()
  if (trimmed === '') return 'empty'
  return trimmed.length > GROUP_NAME_MAX ? 'long' : null
}

export interface GroupDraft {
  readonly name: string
  readonly glyph: NotificationGlyph | null
  readonly color: string | null
  /** Device ids of the person's own devices that receive. */
  readonly devices: readonly number[]
}

export function groupDraftOf(
  instance: GroupInstance | null,
  devices: readonly PersonalDeviceRow[],
): GroupDraft {
  const config = instance?.formValues ?? {}
  const look = lookOf(config)
  const members = memberTargetIds(config)
  return {
    name: instance?.name ?? '',
    glyph: look.glyph,
    color: look.color,
    devices: devices
      .filter((d) => members.includes(appTargetIdOf(d.deviceId)))
      .map((d) => d.deviceId),
  }
}

export function sameDraft(a: GroupDraft, b: GroupDraft): boolean {
  return (
    a.name.trim() === b.name.trim() &&
    a.glyph === b.glyph &&
    a.color === b.color &&
    [...a.devices].sort().join() === [...b.devices].sort().join()
  )
}

/** The `values` of a write: the look, and the members with the person's own devices set from the draft, the others kept. */
export function groupValues(
  draft: GroupDraft,
  stored: Readonly<Record<string, unknown>>,
  allDevices: readonly PersonalDeviceRow[],
): Readonly<Record<string, unknown>> {
  let members = memberRows(stored)
  for (const d of allDevices) {
    members = membersWithDevice({ members }, d.deviceId, draft.devices.includes(d.deviceId))
  }
  return {
    ...(draft.glyph === null ? {} : { glyph: draft.glyph }),
    ...(draft.color === null ? {} : { color: draft.color }),
    members,
  }
}
