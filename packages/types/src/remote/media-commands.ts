/**
 * The COMMAND MAP of a media player (planning#1340): what a role does on this
 * device when the operator overrides it, which sources it offers and how its
 * power is pressed. It is per-device media-player configuration, stored under
 * its own key — never inside the remote, which is layout only.
 *
 * Resolution order of a role (one resolver, `resolveMediaRole`): an override
 * here, else a key the native driver lists, else a method the player has of its
 * own, else absent. A map holds OVERRIDES only: a role the native driver covers
 * needs no entry.
 *
 * A binding is a raw cap call (a cap method called on ONE device with
 * arguments), not a vocabulary step: an IR code is `ir-transmitter.send` on the
 * transmitter, a smart TV is a `switch` or a vendor cap. How many times a
 * command is sent is the CALLER's (`sendCommand({ repeat })`), never stored here.
 */
import { z } from 'zod'
import {
  customKeyOfRole,
  isRemoteCustomKey,
  isRemoteRole,
  isRemoteWidgetRole,
  RemoteRoleSchema,
} from './remote-roles.js'
import {
  irSourceProblem,
  MAX_REMOTE_SOURCES,
  type RemoteSource,
  REMOTE_STEP_DELAY_DEFAULT_MS,
  REMOTE_STEP_DELAY_MAX_MS,
  REMOTE_STEP_DELAY_MIN_MS,
  RemoteSourceSchema,
  remoteSourceSteps,
} from './remote-sources.js'

export const RemoteBindingActionSchema = z.object({
  kind: z.literal('cap'),
  deviceId: z.number().int().nonnegative(),
  cap: z.string().min(1),
  method: z.string().min(1),
  args: z.record(z.string(), z.unknown()).optional(),
  /** The unit the person picked per arg (display only); `args` always hold the cap's own unit. */
  argUnits: z.record(z.string(), z.string().min(1)).optional(),
})
export type RemoteBindingAction = z.infer<typeof RemoteBindingActionSchema>

export const RemoteBindingSchema = z.object({
  action: RemoteBindingActionSchema,
  /**
   * The pause between two sends while the key is HELD (ms). Absent: the hub's
   * default, a physical remote's repeat period. A protocol that repeats slower
   * or faster says so here.
   */
  holdPeriodMs: z.number().int().min(40).max(1000).optional(),
})
export type RemoteBinding = z.infer<typeof RemoteBindingSchema>

export const RemoteCustomButtonSchema = z.object({
  /** The slug after `custom:` in the role. */
  key: z.string().refine(isRemoteCustomKey, { message: 'a lowercase slug' }),
  /** What the operator calls it, and what a voice command may name. */
  name: z.string().min(1).max(60),
})
export type RemoteCustomButton = z.infer<typeof RemoteCustomButtonSchema>

export const IrLibraryFileRefSchema = z.object({
  sourceId: z.string().min(1),
  fileId: z.string().min(1),
})
export type IrLibraryFileRef = z.infer<typeof IrLibraryFileRefSchema>

export const MAX_REMOTE_BINDINGS = 200
export const MAX_REMOTE_CUSTOM_BUTTONS = 100

/**
 * How a player's power is pressed. `auto`: a discrete on / off pair when BOTH
 * roles resolve, else one toggle key plus an assumed state. `discrete` and
 * `toggle` force the style (a device whose pair is unreliable).
 */
export const MEDIA_POWER_STYLES = ['auto', 'discrete', 'toggle'] as const
export const MediaPowerStyleSchema = z.enum(MEDIA_POWER_STYLES)
export type MediaPowerStyle = z.infer<typeof MediaPowerStyleSchema>

/** What the power of a player resolves to once the style is applied. */
export type MediaPowerResolution = 'discrete' | 'toggle' | 'none'

/** Where a role's press comes from, in the one order the resolver tries. */
export const MEDIA_ROLE_RESOLUTIONS = ['override', 'native', 'own-method', 'absent'] as const
export const MediaRoleResolutionSchema = z.enum(MEDIA_ROLE_RESOLUTIONS)
export type MediaRoleResolutionKind = z.infer<typeof MediaRoleResolutionSchema>

export const MediaRoleDescriptionSchema = z.object({
  role: RemoteRoleSchema,
  resolution: MediaRoleResolutionSchema,
  /** The role's name in English, or the operator's name of a custom button. */
  label: z.string(),
})
export type MediaRoleDescription = z.infer<typeof MediaRoleDescriptionSchema>

export const MediaCommandsDescriptionSchema = z.object({
  roles: z.array(MediaRoleDescriptionSchema),
  /** The power style the map's setting and the resolved roles give. */
  power: z.enum(['discrete', 'toggle', 'none']),
  /** The declared sources, for a picker that is not the editor. */
  sources: z.array(RemoteSourceSchema),
})
export type MediaCommandsDescription = z.infer<typeof MediaCommandsDescriptionSchema>

/** A stored source that was left out of a read, and why (the UI shows it). */
export const RemoteRefusedSourceSchema = z.object({
  /** Position in the stored list. */
  index: z.number().int().nonnegative(),
  id: z.string().nullable(),
  name: z.string().nullable(),
  reason: z.string(),
})
export type RemoteRefusedSource = z.infer<typeof RemoteRefusedSourceSchema>

/**
 * The source rules: every OVERRIDDEN step role is bound here (a step the native
 * driver covers is checked by the service, which asks the resolver), ids and
 * names are unique, a channel number belongs to one `digits` source, and no name
 * or id is another source's number.
 */
function refineSources(
  config: { readonly roles: Record<string, unknown>; readonly sources: readonly RemoteSource[] },
  ctx: z.RefinementCtx,
): void {
  const ids = new Set<string>()
  const names = new Set<string>()
  const numbers = new Set<string>()
  config.sources.forEach((source, index) => {
    const fail = (message: string, field: string): void => {
      ctx.addIssue({ code: 'custom', message, path: ['sources', index, field] })
    }
    if (ids.has(source.id)) fail(`source id "${source.id}" is used twice`, 'id')
    ids.add(source.id)
    const name = source.name.trim().toLowerCase()
    if (names.has(name)) fail(`source name "${source.name}" is used twice`, 'name')
    names.add(name)
    if (source.kind === 'digits') {
      if (numbers.has(source.number)) fail(`channel ${source.number} is declared twice`, 'number')
      numbers.add(source.number)
    }
    if (source.kind === 'ir') {
      const problem = irSourceProblem(source)
      if (problem !== null) fail(problem, 'payload')
    }
    for (const role of remoteSourceSteps(source)) {
      if (isRemoteWidgetRole(role)) {
        fail(`"${source.name}" presses ${role}, a layout widget, not a command`, 'steps')
      }
    }
  })
  config.sources.forEach((source, index) => {
    for (const other of config.sources) {
      if (other.kind !== 'digits' || other === source) continue
      for (const field of ['name', 'id'] as const) {
        if (source[field].trim() !== other.number) continue
        ctx.addIssue({
          code: 'custom',
          message: `${field} "${source[field]}" is the channel number of "${other.name}"`,
          path: ['sources', index, field],
        })
      }
    }
  })
}

export const MediaCommandMapSchema = z
  .object({
    /** The OVERRIDES, keyed by role. A role with no entry resolves natively. */
    roles: z.record(z.string(), RemoteBindingSchema),
    power: MediaPowerStyleSchema.default('auto'),
    /**
     * The transmitter device new bindings and an import send through. A binding
     * names its own device, so one command may override it.
     */
    defaultTransmitterId: z.number().int().nonnegative().nullable().default(null),
    /** The code-library file the bindings were taken from ("file in use"). */
    irLibraryFile: IrLibraryFileRefSchema.nullable().default(null),
    customButtons: z.array(RemoteCustomButtonSchema).max(MAX_REMOTE_CUSTOM_BUTTONS),
    /** The sources the operator DECLARED (planning#460). */
    sources: z.array(RemoteSourceSchema).max(MAX_REMOTE_SOURCES).default([]),
    /** The pause between two steps of a source: the television's receiver, not a repeat. */
    stepDelayMs: z
      .number()
      .int()
      .min(REMOTE_STEP_DELAY_MIN_MS)
      .max(REMOTE_STEP_DELAY_MAX_MS)
      .default(REMOTE_STEP_DELAY_DEFAULT_MS),
    /**
     * READ-ONLY: sources a stored map carries that no longer parse, left out of
     * `sources` with the reason (`readStoredMediaCommands`). Never stored.
     */
    refusedSources: z.array(RemoteRefusedSourceSchema).optional(),
  })
  .superRefine((config, ctx) => {
    const roles = Object.keys(config.roles)
    if (roles.length > MAX_REMOTE_BINDINGS) {
      ctx.addIssue({ code: 'custom', message: 'too many commands', path: ['roles'] })
    }
    for (const role of roles) {
      if (isRemoteWidgetRole(role)) {
        ctx.addIssue({
          code: 'custom',
          message: `"${role}" is a layout widget, not a command: it cannot be bound`,
          path: ['roles', role],
        })
      } else if (!isRemoteRole(role)) {
        ctx.addIssue({ code: 'custom', message: `"${role}" is not a role`, path: ['roles', role] })
      }
    }
    const keys = new Set<string>()
    config.customButtons.forEach((button, index) => {
      if (keys.has(button.key)) {
        ctx.addIssue({
          code: 'custom',
          message: `custom button "${button.key}" is listed twice`,
          path: ['customButtons', index, 'key'],
        })
      }
      keys.add(button.key)
    })
    for (const role of roles) {
      const key = customKeyOfRole(role)
      if (key !== null && !keys.has(key)) {
        ctx.addIssue({
          code: 'custom',
          message: `${role} is bound but has no entry in customButtons`,
          path: ['roles', role],
        })
      }
    }
    refineSources(config, ctx)
  })
export type MediaCommandMap = z.infer<typeof MediaCommandMapSchema>

export const EMPTY_MEDIA_COMMANDS: MediaCommandMap = {
  roles: {},
  power: 'auto',
  defaultTransmitterId: null,
  irLibraryFile: null,
  customButtons: [],
  sources: [],
  stepDelayMs: REMOTE_STEP_DELAY_DEFAULT_MS,
}

const StoredSourcesShapeSchema = z.looseObject({ sources: z.array(z.unknown()) })
const SourceIdentitySchema = z.object({ id: z.string(), name: z.string() }).partial()

export type StoredMediaCommandsRead =
  | { readonly success: true; readonly data: MediaCommandMap }
  | { readonly success: false; readonly issues: number }

/**
 * Read a STORED map. A single source that no longer parses (a code the
 * transmitter could not send, a malformed entry) must not make the whole map
 * unreadable: it is left out and named in `refusedSources`, and the other
 * sources and the overrides load. Writing stays strict (`MediaCommandMapSchema`).
 */
export function readStoredMediaCommands(raw: unknown): StoredMediaCommandsRead {
  const shape = StoredSourcesShapeSchema.safeParse(raw)
  if (!shape.success) return finishRead(MediaCommandMapSchema.safeParse(raw))
  const kept: unknown[] = []
  const refused: RemoteRefusedSource[] = []
  shape.data.sources.forEach((candidate, index) => {
    const parsed = RemoteSourceSchema.safeParse(candidate)
    const problem =
      parsed.success && parsed.data.kind === 'ir' ? irSourceProblem(parsed.data) : null
    if (parsed.success && problem === null) {
      kept.push(candidate)
      return
    }
    const identity = SourceIdentitySchema.safeParse(candidate)
    const reason = problem ?? parsed.error?.issues[0]?.message ?? 'not a source'
    refused.push({
      index,
      id: identity.success ? (identity.data.id ?? null) : null,
      name: identity.success ? (identity.data.name ?? null) : null,
      reason,
    })
  })
  const read = finishRead(MediaCommandMapSchema.safeParse({ ...shape.data, sources: kept }))
  if (!read.success || refused.length === 0) return read
  return { success: true, data: { ...read.data, refusedSources: refused } }
}

function finishRead(
  parsed: ReturnType<typeof MediaCommandMapSchema.safeParse>,
): StoredMediaCommandsRead {
  return parsed.success
    ? { success: true, data: parsed.data }
    : { success: false, issues: parsed.error.issues.length }
}

/**
 * THE power decision, one place: which style a player's power is pressed in,
 * from the map's setting and which of the three power roles resolve. `auto`
 * prefers the discrete pair; a forced style that its roles cannot serve is
 * `none` (never silently the other style).
 */
export function decidePowerStyle(
  setting: MediaPowerStyle,
  resolves: { readonly power: boolean; readonly on: boolean; readonly off: boolean },
): MediaPowerResolution {
  const discrete = resolves.on && resolves.off
  if (setting === 'discrete') return discrete ? 'discrete' : 'none'
  if (setting === 'toggle') return resolves.power ? 'toggle' : 'none'
  if (discrete) return 'discrete'
  return resolves.power ? 'toggle' : 'none'
}
