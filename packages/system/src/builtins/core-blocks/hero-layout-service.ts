/**
 * The `hero-layout` provider of core-blocks (D1023): serves the FIXED layouts
 * and the built hero model. Read-only — it stores nothing and edits nothing.
 *
 * `getHeroModel` reads the device, its bindings (per device, D12) and one slice
 * per bound cap through an injected reader, then hands everything to the pure
 * `buildHeroModel`. A slice that cannot be read is simply absent: the model
 * says "not answered", never "off" (D315/D393). The remote's saved command
 * count comes from the remote cap and is `null` when it cannot be asked.
 */
import {
  isKnownChangeTime,
  buildHeroModel,
  hasIntercomBinding,
  projectDeviceDetail,
  resolveControlCall,
  projectDeviceTile,
  projectLinkedActionTile,
  resolveDeviceTile,
  resolveTileCall,
  tileIdentityOf,
  type DeviceTile,
  type DeviceTileDraft,
  type TileRequest,
  DeviceType,
  type Draft,
  type HeroModel,
  type HeroPageAnswers,
  type CapCaller,
  type PersonalDeviceMovement,
  readErrorI18n,
  type HeroRowModel,
  projectDeviceRow,
  type HeroLookups,
  type IHeroLayoutProvider,
  type IScopedLogger,
  type Locale,
  type ReadingQuantity,
  resolveHeroLayout,
  resolveHeroModel,
  resolveHeroRow,
  type SwitchOptions,
  type TileChoice,
  applyChoiceToHero,
  mergeOwnTileChoice,
  tileChoiceParts,
  staleTileChoiceKeys,
  tileControlCalls,
  type TileProjectionContext,
  tileChoiceOptions,
  resolveTileText,
} from '@dominevo/types'
import type { HeroPageReader } from './hero-page-reader.js'

/** What the registry says about the device. */
export interface HeroDeviceFacts {
  readonly type: string
  readonly role: string | null
  readonly name: string
  readonly online: boolean
  readonly features: readonly string[]
  /** The brand or integration name the device comes from, when it is known. */
  readonly integration?: string | null
  /** What a numeric-sensor measures, as stored at adopt. */
  readonly quantity?: ReadingQuantity | null
  /** How the operator reads the device's values; absent = as reported. */
  readonly display?: HeroPageAnswers['display']
  /** The shape of a date the device takes, as stored at adopt. */
  readonly dateTimeShape?: HeroPageAnswers['dateTimeShape']
  /** What the operator chose for the device's tile (planning#1420); absent = automatic. */
  readonly tileChoice?: TileChoice | null
}

/** One cap the device is bound to, as `getBindings` lists it. */
export interface HeroCapBinding {
  readonly capName: string
  /** The methods its bound provider implements; absent = it did not say (every method is offered). */
  readonly implementedMethods?: readonly string[]
}

/** The methods per cap, for the caps whose binding says them. */
function implementedMethodsByCap(
  bindings: readonly HeroCapBinding[],
): Readonly<Record<string, readonly string[]>> {
  return Object.fromEntries(
    bindings.flatMap((b) =>
      b.implementedMethods === undefined ? [] : [[b.capName, b.implementedMethods]],
    ),
  )
}

/** The reads the service needs; the addon wires them to `ctx.api`. */
export interface HeroLayoutReader {
  /** The device facts, or null when the registry does not know it. */
  readonly device: (deviceId: number) => Promise<HeroDeviceFacts | null>
  /** The caps the device is bound to (kebab names), with what each provider implements. */
  readonly caps: (deviceId: number) => Promise<readonly HeroCapBinding[]>
  /** The raw slice of one cap on the device; throws when it cannot be read. */
  readonly slice: (deviceId: number, capName: string) => Promise<unknown>
  /** Saved remote commands; throws when the remote cannot be asked. */
  readonly remoteCommands: (deviceId: number) => Promise<number>
  /**
   * The `switch` provider's `getOptions`: the defaults when it has none (a plain on/off switch);
   * throws when it cannot be asked.
   */
  readonly switchOptions: (deviceId: number) => Promise<SwitchOptions>
  /**
   * Whether the switch that powers the device can be set (`power-source.getStatus().switchSettable`);
   * `null` = not known. Throws when it cannot be asked.
   */
  readonly powerSupplySettable: (deviceId: number) => Promise<boolean | null>
  /**
   * Where a personal device is against its stays, the address in `locale` (`personal-device-app.getMovement`),
   * as `caller` may see it: the stay service refuses a person who is neither the owner nor an administrator.
   * Asked only for a personal device with a `location` binding; throws when it cannot be asked.
   */
  readonly movement?: (
    deviceId: number,
    locale: string,
    caller: CapCaller,
  ) => Promise<PersonalDeviceMovement>
  /** What the page of one device needs beside its slices; asked only for a full hero. */
  readonly page?: HeroPageReader
}

/** What `personal-device-app.getMovement` is called with. */
export type MovementCall = {
  readonly deviceId: number
  readonly locale: string
  readonly caller: CapCaller
}

/**
 * The `movement` reader over a `getMovement` call. The caller travels in the input: the method is
 * `caller: 'required'`, so the addon's link chain refuses a call that holds none.
 */
export function movementReader(
  read: (input: MovementCall) => Promise<PersonalDeviceMovement>,
): NonNullable<HeroLayoutReader['movement']> {
  return (deviceId, locale, caller) => read({ deviceId, locale, caller })
}

/** The refusals of the stay service that mean "this person may not see where it is": no row, no warning. */
const WHERE_REFUSALS: readonly string[] = ['personal-device.not-owner', 'personal-device.not-found']

/** The language and the person a Where row is asked for; absent = not asked. */
interface WhereAsk {
  readonly locale: string
  readonly caller: CapCaller
}

export interface HeroLayoutServiceDeps {
  readonly reader: HeroLayoutReader
  readonly logger: IScopedLogger
  readonly now: () => number
  /**
   * Where each language's catalog comes from (D1112). Hero texts are catalog phrases; this
   * resolves each for every shipped language before the model leaves the hub, so the wire
   * keeps its `{ en, it }` shape. The addon passes `frameworkCatalogLookup`.
   */
  readonly lookups: HeroLookups
}

/** The value action each secondary control answers to. */
const SECONDARY_ACTION: Readonly<Record<string, string>> = {
  level: 'setLevel',
  speed: 'setSpeed',
  position: 'setPosition',
  setpoint: 'setSetpoint',
  modes: 'setMode',
}

/**
 * Whether a projected tile offers `action`: its primary, an action of the unknown-state pair
 * (planning#1465), a run action of its row (planning#1422), or one of its secondary controls.
 */
function offers(tile: DeviceTileDraft, action: string): boolean {
  if (tile.primary !== null && tile.primary.id === action && !tile.primary.needsInput) return true
  if (tile.pair?.some((a) => a.id === action && !a.needsInput) === true) return true
  const inRow = tile.rowActions?.some((u) =>
    u.parts.some((p) => {
      if (p.type === 'action')
        return p.command.via === 'run' && p.command.action === action && !p.needsInput
      return (
        (p.type === 'stepper' || p.type === 'choice') &&
        p.command.via === 'run' &&
        p.command.action === action
      )
    }),
  )
  if (inRow === true) return true
  return tile.secondary.some((s) => SECONDARY_ACTION[s.type] === action)
}

/** The latest `lastChangedAt` any slice reports; `null` when none does. */
function latestChange(slices: Readonly<Record<string, unknown>>): number | null {
  let latest: number | null = null
  for (const slice of Object.values(slices)) {
    if (typeof slice !== 'object' || slice === null) continue
    const at: unknown = Reflect.get(slice, 'lastChangedAt')
    if (isKnownChangeTime(at) && (latest === null || at > latest)) latest = at
  }
  return latest
}

/** What `resolveTileCall` answers. */
type TileCallResult = Awaited<ReturnType<IHeroLayoutProvider['resolveTileCall']>>

const REMOTE_CAP = 'remote'
const SWITCH_CAP = 'switch'
const POWER_SOURCE_CAP = 'power-source'
const LOCATION_CAP = 'location'

/** How long a hero waits for the stays of a personal device; later, it is drawn without its Where row. */
const MOVEMENT_WAIT_MS = 3000

/**
 * The Where row is asked only for a call that carries a caller. The type says every call does (the
 * router stamps it); an addon's or the system's call reaches the provider with none, and then the row
 * is left out: an identity is never made up for it.
 */
function whereAsk(locale: string, caller: CapCaller | undefined): WhereAsk | null {
  return caller === undefined ? null : { locale, caller }
}

/** How often a device's stale-choice line may repeat. */
const STALE_LOG_EVERY_MS = 10 * 60_000

/** Models built at once for a list; the cap bounds the list, this bounds the fan-out on the registry. */
const ROW_MODELS_CONCURRENCY = 16

/** The container a tile stands in for, or `undefined` when the choice is the device's own. */
function standsIn(deviceId: number, choiceFrom: number | undefined): number | undefined {
  return choiceFrom === undefined || choiceFrom === deviceId ? undefined : choiceFrom
}

/**
 * The choice that applies to a model, and the value of the caller's own one. A person's VALUE is
 * looked up as if they could act: reading is not acting, so a view-only tile still shows it. Their
 * CONTROLS are looked up at the caller's level.
 */
function appliedChoice(
  model: Draft<HeroModel>,
  stored: TileChoice | null,
  own: TileChoice | undefined,
): {
  readonly choice: TileChoice | null
  readonly ownValue: TileProjectionContext['ownValue']
} {
  if (own === undefined) return { choice: stored, ownValue: undefined }
  const identity = tileIdentityOf(model.type, model.role)
  const { values } = tileChoiceParts({ ...model, gated: [] }, identity)
  const { controls } = tileChoiceParts(model, identity)
  return {
    choice: mergeOwnTileChoice(own, stored, { values, controls }),
    ownValue: values.find((v) => v.key === own.primaryValue),
  }
}

export class HeroLayoutService implements IHeroLayoutProvider {
  constructor(private readonly deps: HeroLayoutServiceDeps) {}

  readonly getLayout: IHeroLayoutProvider['getLayout'] = async ({ deviceType, role }) => ({
    type: deviceType,
    rows: [...resolveHeroLayout(deviceType, role ?? null).rows],
  })

  readonly getHeroModel: IHeroLayoutProvider['getHeroModel'] = async (input) => {
    // `getHeroModel` takes no locale: the texts of the row are phrases, resolved for every language
    // like the rest of the model; only the address of a stay is read once, in English.
    const draft = await this.draftOf(input.deviceId, input.canActuate, whereAsk('en', input.caller))
    return draft === null ? null : resolveHeroModel(draft, this.deps.lookups)
  }

  /** The model as the builder writes it: texts are phrases until they leave through {@link resolveHeroModel}. */
  private async draftOf(
    deviceId: number,
    canActuate: boolean | undefined,
    where: WhereAsk | null,
  ): Promise<Draft<HeroModel> | null> {
    return (await this.read(deviceId, canActuate, where, deviceId, undefined, true))?.draft ?? null
  }

  /** The draft and the latest state change among the slices it was built from. */
  private async read(
    deviceId: number,
    canActuate: boolean | undefined,
    /** Who asks, in which language; `null` = the Where row is not asked (a tile, a row, a call with no caller). */
    where: WhereAsk | null = null,
    /** The device whose stored tile choice applies; absent = the device itself (a container keeps its own). */
    choiceFrom: number = deviceId,
    /** The caller's OWN choice (planning#1543): wins, field by field, over the stored one. */
    ownChoice?: TileChoice,
    /** The full hero of one device: its page parts are read too. */
    forPage = false,
  ): Promise<{
    readonly draft: Draft<HeroModel>
    /** The same model before any choice led it: what the automatic rules read. */
    readonly plain: Draft<HeroModel>
    /** The raw slices the model was built from: the detail lists readings the model leaves out. */
    readonly slices: Readonly<Record<string, unknown>>
    readonly changedAt: number | null
    readonly talk: boolean
    readonly choice: TileChoice | null
    /** The value the caller picked for themselves, when the device has it: drawn at every level. */
    readonly ownValue: TileProjectionContext['ownValue']
  } | null> {
    const { reader, logger } = this.deps
    const device = await reader.device(deviceId)
    if (device === null) {
      logger.warn('hero model: device not found', { tags: { deviceId } })
      return null
    }
    const bindings = await reader.caps(deviceId)
    const bound = bindings.map((b) => b.capName)
    const slices: Record<string, unknown> = {}
    await Promise.all(
      bound
        .filter((cap) => cap !== REMOTE_CAP)
        .map(async (cap) => {
          try {
            slices[cap] = await reader.slice(deviceId, cap)
          } catch (error) {
            logger.warn('hero model: a cap slice could not be read; drawn as not answered', {
              tags: { deviceId },
              meta: { cap, error: error instanceof Error ? error.message : String(error) },
            })
          }
        }),
    )
    const remoteCommands = await this.remoteCommands(deviceId)
    const switchOptions = bound.includes(SWITCH_CAP)
      ? await this.switchOptions(deviceId)
      : undefined
    const powerSupplySettable = bound.includes(POWER_SOURCE_CAP)
      ? await this.powerSupplySettable(deviceId)
      : null
    const movement =
      where !== null && device.type === DeviceType.PersonalDevice && bound.includes(LOCATION_CAP)
        ? await this.movement(deviceId, where)
        : undefined
    const page = forPage
      ? await reader.page?.({
          deviceId,
          type: device.type,
          caps: bound,
          caller: where?.caller ?? null,
        })
      : undefined
    // A container's stored choice is about the child that stands in for it: its own model never reads it.
    const kept = device.type === DeviceType.Container ? null : (device.tileChoice ?? null)
    const stored = await this.choiceOf(deviceId, choiceFrom, kept)
    const built = buildHeroModel({
      device: {
        id: deviceId,
        type: device.type,
        role: device.role,
        name: device.name,
        online: device.online,
        integration: device.integration ?? null,
        quantity: device.quantity ?? null,
      },
      // The remote is a system cap, never in `getBindings`: it is offered to any
      // type, and its contribution decides (0 commands = no button, unknown = a button).
      caps: [...bound.filter((cap) => cap !== REMOTE_CAP), REMOTE_CAP],
      implementedMethods: implementedMethodsByCap(bindings),
      features: device.features,
      slices,
      now: this.deps.now(),
      remoteCommands,
      access: { canActuate: canActuate ?? true },
      ...(switchOptions !== undefined ? { switchOptions } : {}),
      powerSupplySettable,
      ...(movement === undefined ? {} : { movement }),
      page: {
        ...page,
        ...(device.display === undefined ? {} : { display: device.display }),
        ...(device.dateTimeShape === undefined ? {} : { dateTimeShape: device.dateTimeShape }),
      },
    })
    const stale = staleTileChoiceKeys(built, stored)
    if (stale.length > 0) this.logStale(choiceFrom, stale)
    const { choice, ownValue } = appliedChoice(built, stored, ownChoice)
    const draft = applyChoiceToHero(built, choice)
    const talk = hasIntercomBinding(bound)
    return {
      draft,
      plain: built,
      slices,
      changedAt: latestChange(slices),
      talk,
      choice,
      ownValue,
    }
  }

  /** The stored choice that applies: the device's own, or the container's when it stands in a child. */
  private async choiceOf(
    deviceId: number,
    choiceFrom: number,
    own: TileChoice | null,
  ): Promise<TileChoice | null> {
    if (choiceFrom === deviceId) return own
    try {
      return (await this.deps.reader.device(choiceFrom))?.tileChoice ?? null
    } catch (error) {
      this.deps.logger.warn(
        'tile choice: the stored choice could not be read; drawn as automatic',
        {
          tags: { deviceId: choiceFrom },
          meta: { error: error instanceof Error ? error.message : String(error) },
        },
      )
      return null
    }
  }

  /** One line per device and set of stale keys per {@link STALE_LOG_EVERY_MS}, never one per render. */
  private logStale(deviceId: number, stale: readonly string[]): void {
    const key = `${deviceId}:${stale.join(',')}`
    const now = this.deps.now()
    const last = this.staleLoggedAt.get(key)
    if (last !== undefined && now - last < STALE_LOG_EVERY_MS) return
    this.staleLoggedAt.set(key, now)
    this.deps.logger.warn(
      'tile choice: the device no longer offers a chosen key; drawn as automatic',
      {
        tags: { deviceId },
        meta: { stale },
      },
    )
  }

  private readonly staleLoggedAt = new Map<string, number>()

  /** The picker's read: candidates, the stored choice and the automatic pick, in the caller's language. */
  readonly getTileChoiceOptions: IHeroLayoutProvider['getTileChoiceOptions'] = async ({
    deviceId,
    choiceFrom,
    canActuate,
    locale,
  }) => {
    const from = choiceFrom ?? deviceId
    const built = await this.read(deviceId, canActuate, null, from)
    if (built === null) return null
    const lookup = this.deps.lookups(locale)
    // The candidates and the automatic pick are read from the model no choice has led.
    const draft = tileChoiceOptions(
      built.plain,
      {
        ref: { kind: 'device', deviceId: from },
        authority: from,
        at: built.changedAt ?? this.deps.now(),
        talk: built.talk,
      },
      built.choice,
    )
    const text = (p: Parameters<typeof resolveTileText>[0]) => resolveTileText(p, lookup)
    return {
      ...draft,
      controlCalls: tileControlCalls(built.plain),
      values: draft.values.map((v) => ({
        ...v,
        label: text(v.label),
        display: v.display === null ? null : text(v.display),
      })),
      controls: draft.controls.map((c) => ({ ...c, label: text(c.label) })),
      automatic: {
        ...draft.automatic,
        value:
          draft.automatic.value === null
            ? null
            : {
                ...draft.automatic.value,
                label: text(draft.automatic.value.label),
                display:
                  draft.automatic.value.display === null
                    ? null
                    : text(draft.automatic.value.display),
              },
        primaryControl:
          draft.automatic.primaryControl === null
            ? null
            : {
                ...draft.automatic.primaryControl,
                label: text(draft.automatic.primaryControl.label),
              },
      },
    }
  }

  /** The whole hero of one device in the caller's language; `null` = unknown or unreadable (logged). */
  readonly getDetail: IHeroLayoutProvider['getDetail'] = async ({
    deviceId,
    canActuate,
    choiceFrom,
    ownChoice,
    locale,
    caller,
  }) => {
    try {
      const built = await this.read(
        deviceId,
        canActuate,
        whereAsk(locale, caller),
        choiceFrom ?? deviceId,
        ownChoice,
      )
      if (built === null) return null
      const lookup = this.deps.lookups(locale)
      const tile = resolveDeviceTile(
        projectDeviceTile(built.draft, {
          ref: { kind: 'device', deviceId },
          authority: deviceId,
          at: built.changedAt ?? this.deps.now(),
          talk: built.talk,
          choice: built.choice,
          ownValue: built.ownValue,
          choiceFrom: standsIn(deviceId, choiceFrom),
        }),
        lookup,
      )
      return projectDeviceDetail(built.draft, tile, lookup, built.slices)
    } catch (error) {
      this.deps.logger.warn('device detail: the device could not be read; its detail is absent', {
        tags: { deviceId },
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return null
    }
  }

  /** One tile per request, in order; `null` = the device is unknown or could not be read (logged). */
  readonly getTiles: IHeroLayoutProvider['getTiles'] = async ({ items, canActuate, locale }) => {
    const out: (DeviceTile | null)[] = []
    for (let from = 0; from < items.length; from += ROW_MODELS_CONCURRENCY) {
      const chunk = items.slice(from, from + ROW_MODELS_CONCURRENCY)
      out.push(...(await Promise.all(chunk.map((item) => this.tileOf(item, canActuate, locale)))))
    }
    return out
  }

  private async tileOf(
    item: TileRequest,
    canActuate: boolean | undefined,
    locale: Locale,
  ): Promise<DeviceTile | null> {
    if (item.ref.kind === 'action') {
      // A linked action is no device: nothing is read, it is always ready.
      if (item.action === undefined) return null
      return resolveDeviceTile(
        projectLinkedActionTile({
          actionId: item.ref.actionId,
          name: item.action.name,
          needsInput: item.action.needsInput,
          cameraId: item.authority,
          at: item.action.at ?? this.deps.now(),
          ...(item.notification === undefined ? {} : { notification: item.notification }),
        }),
        this.deps.lookups(locale),
      )
    }
    try {
      const built = await this.read(
        item.deviceId,
        canActuate,
        null,
        item.choiceFrom ?? item.deviceId,
        item.ownChoice,
      )
      if (built === null) return null
      return resolveDeviceTile(
        projectDeviceTile(built.draft, {
          ref: item.ref,
          authority: item.authority,
          at: built.changedAt ?? this.deps.now(),
          talk: built.talk,
          choice: built.choice,
          ownValue: built.ownValue,
          choiceFrom: standsIn(item.deviceId, item.choiceFrom),
          ...(item.iconOverride === undefined ? {} : { iconOverride: item.iconOverride }),
          ...(item.notification === undefined ? {} : { notification: item.notification }),
        }),
        this.deps.lookups(locale),
      )
    } catch (error) {
      this.deps.logger.warn('device tile: the device could not be read; its tile is absent', {
        tags: { deviceId: item.deviceId },
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return null
    }
  }

  /**
   * The call a tile action runs. The model is rebuilt NOW; an action the projected tile does not
   * offer is `stale`, whatever the caller remembers of an older tile.
   */
  readonly resolveTileCall: IHeroLayoutProvider['resolveTileCall'] = async ({
    deviceId,
    canActuate,
    choiceFrom,
    ownChoice,
    action,
    value,
    locale,
  }): Promise<TileCallResult> => {
    let built: Awaited<ReturnType<HeroLayoutService['read']>>
    try {
      built = await this.read(deviceId, canActuate, null, choiceFrom ?? deviceId, ownChoice)
    } catch (error) {
      this.deps.logger.warn('device tile: the device could not be read for an action', {
        tags: { deviceId },
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return { status: 'refused', reason: 'unavailable' }
    }
    if (built === null) return { status: 'refused', reason: 'unavailable' }
    const draft: DeviceTileDraft = projectDeviceTile(built.draft, {
      ref: { kind: 'device', deviceId },
      authority: deviceId,
      at: built.changedAt ?? this.deps.now(),
      talk: built.talk,
      choice: built.choice,
      ownValue: built.ownValue,
      choiceFrom: standsIn(deviceId, choiceFrom),
    })
    if (!offers(draft, action)) return { status: 'refused', reason: 'stale' }
    const resolved = resolveTileCall(
      built.draft,
      tileIdentityOf(built.draft.type, built.draft.role),
      action,
      value,
    )
    if (!resolved.ok) return { status: 'refused', reason: resolved.reason }
    return {
      status: 'ok',
      call: resolved.call,
      confirm: resolved.confirm,
      tile: resolveDeviceTile(draft, this.deps.lookups(locale)),
    }
  }

  /** What a detail control runs; the same read, tile and refusals as {@link resolveTileCall}. */
  readonly resolveControlCall: IHeroLayoutProvider['resolveControlCall'] = async ({
    deviceId,
    canActuate,
    choiceFrom,
    ownChoice,
    controlId,
    value,
    locale,
  }): Promise<TileCallResult> => {
    let built: Awaited<ReturnType<HeroLayoutService['read']>>
    try {
      built = await this.read(deviceId, canActuate, null, choiceFrom ?? deviceId, ownChoice)
    } catch (error) {
      this.deps.logger.warn('device detail: the device could not be read for a control', {
        tags: { deviceId },
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return { status: 'refused', reason: 'unavailable' }
    }
    if (built === null) return { status: 'refused', reason: 'unavailable' }
    const resolved = resolveControlCall(built.draft, controlId, value)
    if (!resolved.ok) return { status: 'refused', reason: resolved.reason }
    const draft: DeviceTileDraft = projectDeviceTile(built.draft, {
      ref: { kind: 'device', deviceId },
      authority: deviceId,
      at: built.changedAt ?? this.deps.now(),
      talk: built.talk,
      choice: built.choice,
      ownValue: built.ownValue,
      choiceFrom: standsIn(deviceId, choiceFrom),
    })
    return {
      status: 'ok',
      call: resolved.call,
      confirm: resolved.confirm,
      tile: resolveDeviceTile(draft, this.deps.lookups(locale)),
    }
  }

  /**
   * One row per requested id, in order. `null` means "no row": either the registry
   * does not know the device, or reading it failed (logged, tagged). Both read as
   * "unknown", never as an empty row. A repeated id is read once.
   */
  readonly getRowModels: IHeroLayoutProvider['getRowModels'] = async ({
    deviceIds,
    canActuate,
  }) => {
    const unique = [...new Set(deviceIds)]
    const byId = new Map<number, HeroRowModel | null>()
    for (let from = 0; from < unique.length; from += ROW_MODELS_CONCURRENCY) {
      const chunk = unique.slice(from, from + ROW_MODELS_CONCURRENCY)
      const rows = await Promise.all(chunk.map((id) => this.rowOf(id, canActuate)))
      chunk.forEach((id, i) => byId.set(id, rows[i] ?? null))
    }
    return deviceIds.map((id) => byId.get(id) ?? null)
  }

  private async rowOf(
    deviceId: number,
    canActuate: boolean | undefined,
  ): Promise<HeroRowModel | null> {
    try {
      const draft = await this.draftOf(deviceId, canActuate, null)
      return draft === null ? null : resolveHeroRow(projectDeviceRow(draft), this.deps.lookups)
    } catch (error) {
      this.deps.logger.warn('hero row: the device could not be read; its row is absent', {
        tags: { deviceId },
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
      return null
    }
  }

  /**
   * What the switch can do. A provider without `getOptions` answers the defaults through the
   * reader; a read that FAILED is unknown — the hero draws on/off, as before (D315) — and is
   * logged with the device.
   */
  private async switchOptions(deviceId: number): Promise<SwitchOptions | undefined> {
    try {
      return await this.deps.reader.switchOptions(deviceId)
    } catch (error) {
      this.deps.logger.warn('hero model: the switch options could not be read; on/off drawn', {
        tags: { deviceId },
        meta: {
          error: error instanceof Error ? error.message : String(error),
        },
      })
      return undefined
    }
  }

  /**
   * The stays of a personal device, bounded: a slow address lookup must not hold the hero. A read
   * that did not answer is absent (the hero says nothing about where) and logged, never "unknown".
   */
  private async movement(
    deviceId: number,
    where: WhereAsk,
  ): Promise<PersonalDeviceMovement | undefined> {
    const read = this.deps.reader.movement
    if (read === undefined) return undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), MOVEMENT_WAIT_MS)
      })
      return await Promise.race([read(deviceId, where.locale, where.caller), timeout])
    } catch (error) {
      const code = readErrorI18n(error)?.code
      if (code !== undefined && WHERE_REFUSALS.includes(code)) {
        this.deps.logger.debug(
          'hero model: this caller may not see where the device is; no Where row',
          {
            tags: { deviceId },
            meta: { code },
          },
        )
        return undefined
      }
      this.deps.logger.warn(
        'hero model: the stays of a personal device did not answer; no Where row',
        {
          tags: { deviceId },
          meta: { error: error instanceof Error ? error.message : String(error) },
        },
      )
      return undefined
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  /** Whether the supply's switch can be set; a failed read is unknown (on/off drawn), logged. */
  private async powerSupplySettable(deviceId: number): Promise<boolean | null> {
    try {
      return await this.deps.reader.powerSupplySettable(deviceId)
    } catch (error) {
      this.deps.logger.warn(
        'hero model: the power supply status could not be read; power on/off drawn',
        {
          tags: { deviceId },
          meta: {
            error: error instanceof Error ? error.message : String(error),
          },
        },
      )
      return null
    }
  }

  private async remoteCommands(deviceId: number): Promise<number | null> {
    try {
      return await this.deps.reader.remoteCommands(deviceId)
    } catch (error) {
      this.deps.logger.warn(
        'hero model: the remote could not be asked; its button shows without a count',
        {
          tags: { deviceId },
          meta: { error: error instanceof Error ? error.message : String(error) },
        },
      )
      return null
    }
  }
}
