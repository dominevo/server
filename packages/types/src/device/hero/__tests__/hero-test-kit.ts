import { DeviceRole, DeviceType } from '../../device-type.js'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import { buildHeroModel, type HeroModelInput } from '../build-hero-model.js'
import type { Draft } from '../hero-draft.js'
import type { HeroAction, HeroControl, HeroModel, HeroRow } from '../hero-model.js'
import type { HeroMeasurement } from '../hero-measurement.js'
import {
  resolveHeroMeasurement,
  resolveHeroModel,
  resolveHeroRow,
  type HeroLookups,
} from '../hero-resolve.js'
import { projectDeviceRow, type HeroRowModel } from '../hero-row.js'

export const NOW = 1_700_000_000_000

/**
 * A plug-in heater as the fixtures name it: a `switch` with role
 * `switch-heater` (D1033). `kindOf` turns it into the pair the model reads.
 */
export const PLUG_HEATER = 'switch+switch-heater'

/** A device's type and role, the plug-in heater token unfolded. */
export interface FixtureKind {
  readonly type: string
  readonly role: string | null
}

export function kindOf(type: string, role: string | null): FixtureKind {
  return type === PLUG_HEATER
    ? { type: DeviceType.Switch, role: DeviceRole.SwitchHeater }
    : { type, role }
}

/** The catalogs the way the hub reads them: the package's own files, every language. */
export const LOOKUPS: HeroLookups = (locale) => frameworkCatalogLookup(locale)

/** The wire model of a draft (what the viewer receives). */
export const wire = (draft: Draft<HeroModel>): HeroModel => resolveHeroModel(draft, LOOKUPS)

/** The wire reading of a draft measurement. */
export const measurementWire = (draft: Draft<HeroMeasurement>): HeroMeasurement =>
  resolveHeroMeasurement(draft, LOOKUPS)

/** The wire row projected from a draft model. */
export const rowWire = (draft: Draft<HeroModel>): HeroRowModel =>
  resolveHeroRow(projectDeviceRow(draft), LOOKUPS)

/** `buildHeroModel`, resolved to the wire model. */
export const buildWire = (input: HeroModelInput): HeroModel => wire(buildHeroModel(input))

export function buildDraft(
  type: string,
  caps: readonly string[],
  slices: Record<string, unknown> = {},
  features: readonly string[] = [],
  online = true,
): Draft<HeroModel> {
  return buildHeroModel({
    device: { id: 7, ...kindOf(type, null), name: 'Dev', online },
    caps,
    features,
    slices,
    now: NOW,
    remoteCommands: null,
    access: { canActuate: true },
  })
}

export function build(
  type: string,
  caps: readonly string[],
  slices: Record<string, unknown> = {},
  features: readonly string[] = [],
  online = true,
): HeroModel {
  return wire(buildDraft(type, caps, slices, features, online))
}

/** A device whose bindings say which methods each provider implements (`getBindings`). */
export function buildImplementing(
  type: string,
  slices: Record<string, unknown>,
  implementedMethods: Readonly<Record<string, readonly string[]>>,
): HeroModel {
  return buildWire({
    device: { id: 7, ...kindOf(type, null), name: 'Dev', online: true },
    caps: Object.keys(slices),
    implementedMethods,
    features: [],
    slices,
    now: NOW,
    remoteCommands: null,
    access: { canActuate: true },
  })
}

export function rowOf(m: HeroModel, id: HeroRow['id']): HeroRow {
  const r = m.rows.find((x) => x.id === id)
  if (r === undefined) throw new Error(`no row ${id}`)
  return r
}

/** Every action a row offers, toggles flattened to their two sides. */
export function actionsOf(controls: readonly HeroControl[]): HeroAction[] {
  return controls.flatMap((c) =>
    c.kind === 'action' ? [c.action] : c.kind === 'toggle' ? [c.turnOn, c.turnOff] : [],
  )
}

export const methods = (m: HeroModel, id: HeroRow['id']): string[] =>
  actionsOf(rowOf(m, id).controls).map((a) => a.call.method)

export function primaryOf(m: HeroModel, id: HeroRow['id']): HeroAction | undefined {
  return actionsOf(rowOf(m, id).controls).find((a) => a.emphasis === 'primary')
}
