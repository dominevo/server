/**
 * The IR code library (planning#1130) as the remote editor uses it: a file's
 * commands become bindings through the SAME drafts the whole-file imports run
 * (`smartIrDraft`, with `flipperRole` naming a Flipper file's buttons), so a
 * command lands on a role exactly as an import of that file would put it. Pure:
 * no hook, no translation.
 */
import { type RemoteEditorConfig } from './remote-editor-config'
import {
  customKeyOfRole,
  customRole,
  flipperRole,
  type IrLearnResult,
  type IrLibraryCommandOut,
  type IrLibraryError,
  type IrLibraryFormat,
  type IrLibraryFileRef,
  type RemoteBinding,
  type SmartIrDraft,
  type SmartIrSkipped,
  smartIrDraft,
  smartIrRole,
  type TransmitSettings,
  TransmitSettingsSchema,
} from '@dominevo/types'
import { applyDraft, type BindableRole } from './remote-config-model'

/** The role a library command name fills in this format, or undefined for a custom button. */
export function roleOfLibraryName(format: IrLibraryFormat, name: string): string | undefined {
  return format === 'flipper' ? flipperRole(name) : smartIrRole(name)
}

/** The whole file as the draft an import would apply. */
export function libraryDraft(
  format: IrLibraryFormat,
  commands: readonly IrLibraryCommandOut[],
  transmitterId: number,
): SmartIrDraft {
  return smartIrDraft(
    {
      commands: commands.map((c) => ({ name: c.name, group: c.group, payload: c.code })),
      interCommandDelayMs: 0,
    },
    { transmitterDeviceId: transmitterId },
    format === 'flipper' ? { roleOf: flipperRole } : {},
  )
}

function normalised(name: string): string {
  return name.trim().toLowerCase()
}

/**
 * The binding the draft holds for a role of this remote. A known role is found
 * by key; a custom button by the name the file spells it (the draft's own key
 * is a slug of that name, never the remote's key).
 */
export function draftBindingFor(
  draft: SmartIrDraft,
  role: BindableRole,
): RemoteBinding | undefined {
  if (!role.custom) return draft.bindings[role.role]
  if (role.name === null) return undefined
  const wanted = normalised(role.name)
  const match = draft.customButtons.find((b) => normalised(b.name) === wanted)
  return match === undefined ? undefined : draft.bindings[customRole(match.key)]
}

/** The library command a role's draft binding came from, for the suggestion's label. */
export function commandNameFor(
  format: IrLibraryFormat,
  commands: readonly IrLibraryCommandOut[],
  role: BindableRole,
): string | null {
  const hit = commands.find((c) =>
    role.custom
      ? role.name !== null && normalised(c.name) === normalised(role.name)
      : roleOfLibraryName(format, c.name) === role.role ||
        (role.role === 'power' && normalised(c.name) === 'on') ||
        (role.role === 'power' && normalised(c.name) === 'off'),
  )
  return hit?.name ?? null
}

/** One command, bound to a chosen role (the key the operator selected). */
export function bindingOfLibraryCommand(
  command: IrLibraryCommandOut,
  transmitterId: number,
): RemoteBinding | undefined {
  const PICK = 'pick'
  const draft = smartIrDraft(
    {
      commands: [{ name: PICK, group: 'command', payload: command.code }],
      interCommandDelayMs: 0,
    },
    { transmitterDeviceId: transmitterId },
    { roleOf: (name) => (name === PICK ? PICK : undefined) },
  )
  return draft.bindings[PICK]
}

export interface LibraryMatch {
  readonly role: string
  readonly binding: RemoteBinding
}

/**
 * The roles of the remote the file serves, in the order the editor lists them,
 * each with its binding. `onlyFree` keeps the roles that have no binding yet.
 */
export function libraryMatches(
  draft: SmartIrDraft,
  roles: readonly BindableRole[],
  config: RemoteEditorConfig,
  onlyFree: boolean,
): readonly LibraryMatch[] {
  const out: LibraryMatch[] = []
  for (const role of roles) {
    if (onlyFree && config.bindings[role.role] !== undefined) continue
    const binding = draftBindingFor(draft, role)
    if (binding !== undefined) out.push({ role: role.role, binding })
  }
  return out
}

/** The role names the coverage call is asked about: the standard roles of the remote (the cap matches by role). */
export function coverageRoleNames(roles: readonly BindableRole[]): readonly string[] {
  return roles.filter((r) => customKeyOfRole(r.role) === null).map((r) => r.role)
}

/** The config with these bindings taken in; a role already bound is replaced only by the caller's choice. */
export function withLibraryBindings(
  config: RemoteEditorConfig,
  matches: readonly LibraryMatch[],
  ref: IrLibraryFileRef | null,
): RemoteEditorConfig {
  const bindings = { ...config.bindings }
  for (const m of matches) bindings[m.role] = m.binding
  return { ...config, bindings, irLibraryFile: ref ?? config.irLibraryFile }
}

/**
 * What "bind all" takes from a file: the codes for the keys the remote has and
 * leaves unbound (a bound key is replaced only by choosing Use on it), plus a new
 * custom button, with its code, for every file command that has no key yet.
 */
export function bindAllDraft(
  draft: SmartIrDraft,
  roles: readonly BindableRole[],
  config: RemoteEditorConfig,
): SmartIrDraft {
  const free = libraryMatches(draft, roles, config, true)
  const known = new Set(config.customButtons.map((b) => b.key))
  const added = draft.customButtons.filter((b) => !known.has(b.key))
  const bindings: Record<string, RemoteBinding> = {}
  for (const m of free) bindings[m.role] = m.binding
  for (const b of added) {
    const binding = draft.bindings[customRole(b.key)]
    if (binding !== undefined) bindings[customRole(b.key)] = binding
  }
  return { bindings, customButtons: added, skipped: draft.skipped }
}

/** The file's commands that cannot be bound, each once with its reason: the file's own list first, then the conversion's. */
export function skippedOf(
  fromFile: readonly SmartIrSkipped[],
  draft: SmartIrDraft,
): readonly SmartIrSkipped[] {
  const seen = new Set<string>()
  return [...fromFile, ...draft.skipped].filter((s) => {
    if (seen.has(s.name)) return false
    seen.add(s.name)
    return true
  })
}

/** The config with a bind-all draft taken in, and the file remembered when asked. */
export function withLibraryDraft(
  config: RemoteEditorConfig,
  draft: SmartIrDraft,
  ref: IrLibraryFileRef | null,
): RemoteEditorConfig {
  return { ...applyDraft(config, draft), irLibraryFile: ref ?? config.irLibraryFile }
}

/** `retryAt` of a rate limit, in epoch ms; null for any other reason or when the host did not say. */
export function retryAtOf(error: IrLibraryError): number | null {
  return error.reason === 'rate-limited' ? error.retryAt : null
}

function timingsOf(binding: RemoteBinding): readonly number[] | null {
  const timings = binding.action.args?.['timings']
  return Array.isArray(timings) && timings.every((n) => typeof n === 'number') ? timings : null
}

/** The role of this config that already sends the same pulse train, or null. */
export function boundRoleOf(config: RemoteEditorConfig, binding: RemoteBinding): string | null {
  const wanted = timingsOf(binding)
  if (wanted === null) return null
  const hit = Object.entries(config.bindings).find(([, b]) => {
    const have = timingsOf(b)
    return have !== null && have.length === wanted.length && have.every((n, i) => n === wanted[i])
  })
  return hit?.[0] ?? null
}

/** What `ir-transmitter.send` takes for a binding's code: Prova sends the same call a press makes. */
export type IrSendInput = {
  readonly deviceId: number
  readonly timings: number[]
  readonly settings?: TransmitSettings
}

export function sendInputOf(binding: RemoteBinding): IrSendInput | null {
  const timings = timingsOf(binding)
  if (timings === null) return null
  const settings = TransmitSettingsSchema.safeParse(binding.action.args?.['settings'])
  return {
    deviceId: binding.action.deviceId,
    timings: [...timings],
    ...(settings.success ? { settings: settings.data } : {}),
  }
}

/** A code the transmitter learned, as the binding a press sends: the native code kept as such, else the timings. */
export function bindingOfLearned(result: IrLearnResult, transmitterId: number): RemoteBinding {
  const base = {
    kind: 'cap',
    deviceId: transmitterId,
    cap: 'ir-transmitter',
    method: 'send',
  } as const
  if (result.native !== null) {
    return { action: { ...base, args: { native: result.native } } }
  }
  return {
    action: {
      ...base,
      args: {
        timings: result.timings,
        ...(result.carrierHz === null ? {} : { settings: { carrierHz: result.carrierHz } }),
      },
    },
  }
}
