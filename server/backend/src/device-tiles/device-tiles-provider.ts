/**
 * The hub provider of `device-tiles` (planning#1282).
 *
 * A tile is the hero model projected, so this provider ASKS `hero-layout` for the tile and
 * for the call a tile action runs (`getTiles`, `resolveTileCall`); it never names a cap, a
 * method or arguments of its own. What it owns is WHO may see and run: the linked set of a
 * camera, the ownership gate, `view`, the subject's `run` right, and the phone-locked line
 * for a device credential on a guarded tile. Every gate lives in `camera-controls/linked-set`
 * once and is shared with `camera-controls`.
 *
 * `run`, in the order it is applied:
 *   1. a camera's linked target must be linked to THAT camera (`not-linked`, or `unavailable`
 *      when the link could not be read);
 *   2. the subject must see the device (`no-access`);
 *   3. the hero rebuilds the model NOW: an action the tile does not offer is `stale`, a value
 *      outside the control is `invalid-value`;
 *   4. the subject must run the model's own call (`no-access`);
 *   5. a device credential on a guarded tile needs `unlocked: true` (`phone-locked`);
 *   6. the command runs observed, as the subject (D1022, D1062).
 *
 * Every refusal is typed and logged with the device's `deviceId`. A read that fails is
 * `unavailable` or an absent tile, never an empty answer (D315).
 */
import { createHash } from 'node:crypto'
import {
  restrictOscillation,
  restrictSecondary,
  restrictTile,
  type MayRun,
  type TileVerdict,
} from './restrict-tile.js'
import type { GridPresets } from './grid-presets.js'
import type { WidgetLibrary, LibraryActor } from './widget-library.js'
import {
  ALARM_CHANGED_MEANWHILE_CODE,
  ALARM_OPEN_DEVICES_CODE,
  ALARM_OUTSIDE_SCHEDULE_CODE,
  callGuarded,
  IconKeySchema,
  resolveStandInChild,
  standInSourcesIgnored,
  kebabToCamel,
  LOCATION_ICON_FALLBACK,
  resolveIconKey,
  tileIdentityOf,
  tileNotificationDefault,
  type CapCaller,
  type CatalogLookup,
  levelSpecOf,
  projectDeviceDesign,
  wiredKey,
  type WidgetLibraryResult,
  type DeviceDetail,
  type DeviceTile,
  FanOscillationAxisResultSchema,
  type Area,
  type IconKey,
  type ReadValueItem,
  type ReadValueResult,
  type ResolvedWidget,
  type IDeviceTilesProvider,
  type IHeroLayoutProvider,
  type Locale,
  type TileChoice,
  type HeroTileChoiceOptions,
  type TileChoiceOptions,
  type TileChoicePatch,
  applyTileChoicePatch,
  TILE_SECONDARY_MAX,
  type TileContainer,
  type TileLocation,
  type TileRef,
  type TileRequest,
  type TileRunRefusal,
  type TileRunResult,
  type TileSections,
  type TileSource,
  widgetPresetsFor,
} from '@dominevo/types'
import type { ClusterMetricsReader } from './cluster-metrics.js'
import { choiceMark, chosenOf, ownChoice, ownChoicesOf, type ChoiceMark } from './own-choice.js'
import { readValues as readWidgetValues } from './read-values.js'
import { type CoreBlocksPort, readGroupMemberIds } from './group-members.js'
import type { TodayExtremesReader } from './today-extremes.js'
import { type DeviceStatesPort, fleetReader } from './fleet-snapshot.js'
import { type HealthPorts, healthReads } from './health/health-reads.js'
import { type ResolvedPage, resolveWidgets as resolvePage } from './resolve-widgets.js'
import { REAL_CLOCK, readInTime, type SharedReadClock, sharedRead } from './shared-read.js'
import type { WidgetWatchTap } from './widget-watch/widget-watch.js'
import { followsControlDefault, isShownInNotification } from '../camera-controls/quick-control.js'
import {
  actionErrorCode,
  createLinkedSet,
  errorText,
  type DefaultShownInput,
  type DeviceListPort,
  type LinkedActionInfo,
  type LinkedSetDeps,
  type LinkedSubject,
  type SectionDevice,
  type ShownDevice,
} from '../camera-controls/linked-set.js'

/**
 * The containers among `visible` and what each folds in (planning#1361). A child is folded
 * under the parent `device-manager` listed it under (`groupParentId`, computed once by the
 * server for every list; nothing here decides nesting). Every visible device with visible
 * children folds them, so they are not listed twice. Only a STRUCTURAL container stands in with
 * one of them (`resolveStandInChild`, over the VISIBLE children only, so a caller never learns
 * of one it may not see); any other parent keeps its own tile (`primaryChildId` null): a camera,
 * a host, a device that absorbed its actuator and is the thermostat itself (planning#1524). A
 * child whose parent is not visible stays a device of its own: the caller saw it before, and
 * still does.
 */
function containersOf(visible: readonly SectionDevice[]): readonly FoldedContainer[] {
  const visibleIds = new Set(visible.map((d) => d.id))
  const byParent = new Map<number, SectionDevice[]>()
  for (const d of visible) {
    const parentId = d.groupParentId
    if (parentId === null || parentId === undefined || !visibleIds.has(parentId)) continue
    byParent.set(parentId, [...(byParent.get(parentId) ?? []), d])
  }
  return visible
    .filter((d) => (byParent.get(d.id) ?? []).length > 0)
    .map((container) => {
      const children = byParent.get(container.id) ?? []
      const primary = container.isCamera
        ? null
        : resolveStandInChild(
            container,
            children.map((c) => ({
              id: c.id,
              stableId: c.stableId ?? '',
              type: c.type ?? '',
              ...(c.role !== undefined && c.role !== null ? { role: c.role } : {}),
              name: c.name,
            })),
          )
      const primaryArea = children.find((c) => c.id === primary?.id)?.areaId
      const areaId =
        container.areaId ??
        primaryArea ??
        children.find((c) => c.areaId !== null && c.areaId !== undefined)?.areaId
      return {
        tile: {
          id: container.id,
          primaryChildId: primary?.id ?? null,
          childIds: children.map((c) => c.id),
        },
        areaId,
      }
    })
}

/** A device that is drawn in a list: enabled, and not hidden by the operator. */
const isListed = (device: SectionDevice): boolean =>
  !device.disabled && device.display?.hidden !== true

/**
 * Whether what the caller may see is the person's own reach: a sign-in (an administrator's is
 * `interactive`, anybody else's carries `features`) or a phone's credential (`deviceBinding`).
 * Any other credential has a list of its own, which a provider is not told.
 */
const reachesAsThePerson = (caller: CapCaller): boolean =>
  caller.interactive === true || caller.features !== undefined || caller.deviceBinding !== undefined

/** The child a container's row stands in with; the row keeps the container's name and icon. */
interface StandIn {
  readonly childId: number
  readonly name: string | undefined
  readonly icon: IconKey | undefined
}

/** A container as listed, with the room it sits in (its own, else its primary child's, else a child's). */
interface FoldedContainer {
  readonly tile: TileContainer
  readonly areaId: string | null | undefined
}

/** The slice of `hero-layout` this provider calls. */
export type HeroTilesPort = Pick<
  IHeroLayoutProvider,
  'getTiles' | 'getDetail' | 'resolveTileCall' | 'resolveControlCall' | 'getTileChoiceOptions'
>

export interface DeviceTilesDeps extends LinkedSetDeps {
  /** The hub-wide widget library (planning#1388). */
  readonly widgetLibrary: WidgetLibrary
  /** The per-user grid presets (planning#1431). */
  readonly gridPresets: GridPresets
  /** Resolved per call; `null` = not there (a refusal, never an empty list). */
  readonly heroLayout: () => HeroTilesPort | null
  /** The device list the sections are built from. */
  readonly deviceList: () => DeviceListPort | null
  /** What the automatic lists and computed values are judged on. */
  readonly deviceStates: () => DeviceStatesPort | null
  /** Where the members of a group are read from (planning#1696). */
  readonly coreBlocks: () => CoreBlocksPort | null
  /** The clock their shared read is spaced with; the real one unless a spec gives another. */
  readonly clock?: SharedReadClock
  /** The readers behind the `node-metric` and `pipeline` value kinds (administrators only). */
  readonly clusterMetrics: ClusterMetricsReader
  /** Today's minimum and maximum of a device value, for `readValues`. */
  readonly todayExtremes: TodayExtremesReader
  /** The words of the framework catalogs in a language (the group and reading labels of a design). */
  readonly catalogLookup: (locale: Locale) => CatalogLookup
  /**
   * The display name of every add-on by its id (planning#1547). Throws, or answers an empty map, when
   * they cannot be read: the sources are then absent.
   */
  readonly addonNames: () => ReadonlyMap<string, string>
  /** The sources of the system widgets, besides the devices (planning#1667). */
  readonly health: HealthPorts
  /** Learns what a phone's widgets show from its own reads (planning#1443). Absent: nothing is learned. */
  readonly watch?: WidgetWatchTap
}

/**
 * The two-state tile actions and the primary the tile offers once the device is in the
 * commanded state: `turnOn` on a device that is on finds `turnOff` as the primary.
 */
const TWO_STATE_OPPOSITE: Readonly<Record<string, string>> = {
  turnOn: 'turnOff',
  turnOff: 'turnOn',
  lock: 'unlock',
  unlock: 'lock',
  open: 'close',
  close: 'open',
}

/**
 * The tile states that ARE the commanded state, per action. The opposite primary alone is not
 * enough (a `partial` cover offers `close`, yet is not open). A heater or climate that is
 * powered but idle counts as on: its primary is `turnOff`, so the power IS on.
 */
const SATISFIED_STATES: Readonly<Record<string, readonly string[]>> = {
  turnOn: ['on', 'heating', 'heat', 'cool', 'idle'],
  turnOff: ['off'],
  lock: ['locked'],
  unlock: ['unlocked'],
  open: ['open'],
  close: ['closed'],
}

/** What the caller is told when a list cannot be built; the cause is in the log. */
const UNAVAILABLE = 'device tiles are unavailable'

/** The coded failures of a device command that a tile names; any other one is `unavailable` (planning#1622). */
const COMMAND_REFUSALS: ReadonlyMap<string, TileRunRefusal> = new Map<string, TileRunRefusal>([
  [ALARM_OUTSIDE_SCHEDULE_CODE, 'outside-schedule'],
  [ALARM_CHANGED_MEANWHILE_CODE, 'changed-meanwhile'],
  [ALARM_OPEN_DEVICES_CODE, 'open-devices'],
])

/** The one `view` path every tile read is judged by. */
const VIEW_PATH = 'heroLayout.getHeroModel'

const DEFAULT_LOCALE: Locale = 'en'

/** The tile is in a camera's notification when nothing was chosen (the tile defaults, one table). */
export function tileShownByDefault(input: DefaultShownInput): boolean {
  // A switch (one of the camera's OWN functions is off), a thermostat and a water heater keep the
  // camera-controls rule: the two lists share one stored choice, so they share its default.
  if (followsControlDefault(input.caps)) {
    return isShownInNotification({
      cameraId: input.cameraId,
      features: input.caps,
      info: input.info,
    })
  }
  return tileNotificationDefault(tileIdentityOf(input.info.type, input.info.role ?? null))
}

function iconOverrideOf(icon: string | undefined): IconKey | undefined {
  if (icon === undefined) return undefined
  const parsed = IconKeySchema.safeParse(icon)
  return parsed.success ? parsed.data : undefined
}

const refKey = (ref: TileRef): string =>
  ref.kind === 'action' ? `a:${ref.actionId}` : `d:${ref.deviceId}`

/**
 * The change token of an answer: a hash over what the answer SAYS, so any change a client
 * would draw differently changes it, and an unchanged one never does. The ordered refs (a tile
 * unlinked, hidden or lost to the caller leaves the list), the locale, and every field of each
 * tile (state, name, icon, value, controls, notification flags). A tile that is absent is its
 * own mark. The caller's own choices (planning#1543) join it as they were SENT, so two choices
 * never share a revision; without one the revision is what it always was.
 */
export function revisionOf(
  locale: Locale,
  tiles: readonly (DeviceTile | null)[],
  choices: readonly ChoiceMark[] = [],
): string {
  const rows = tiles.map((t) => (t === null ? null : [refKey(t.ref), t]))
  return createHash('sha1')
    .update(JSON.stringify(choices.length === 0 ? [locale, rows] : [locale, rows, choices]))
    .digest('base64url')
}

const revisionOfPage = (widgets: readonly ResolvedWidget[], watch: readonly number[]): string =>
  createHash('sha1')
    .update(JSON.stringify([widgets, watch]))
    .digest('base64url')

/** The rooms of `devices`, each device under its OWN area; a room with none of them is not listed. */
function roomsOf(devices: readonly SectionDevice[], areas: readonly Area[]): TileLocation[] {
  const byArea = new Map<string, readonly number[]>()
  for (const d of devices) {
    if (d.areaId === null || d.areaId === undefined) continue
    byArea.set(d.areaId, [...(byArea.get(d.areaId) ?? []), d.id])
  }
  return areas
    .filter((area) => byArea.has(area.id))
    .map((area) => ({
      id: area.id,
      name: area.name,
      icon: resolveIconKey(area.icon, LOCATION_ICON_FALLBACK),
      deviceIds: [...(byArea.get(area.id) ?? [])],
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

type DeviceDesignEntry = Awaited<
  ReturnType<IDeviceTilesProvider['getDeviceDesigns']>
>['designs'][number]

/** What a picker is answered from: the options, and what judges them for a caller. */
interface ChoiceOptions extends Pick<HeroTileChoiceOptions, 'controlCalls'> {
  readonly options: TileChoiceOptions
  /** The device the controls act on: the container's stand-in child, else the device itself. */
  readonly modelId: number
}

type RunInput = Parameters<IDeviceTilesProvider['run']>[0]

/** What every device run shares: who, the phone state and the language. */
interface RunCommon {
  readonly caller: CapCaller
  readonly unlocked?: boolean
  /** The `choiceFrom` of the tile that was acted on (a tile standing in for a container). */
  readonly choiceFrom?: number
  /** The caller's own choice that tile was drawn with (planning#1543). */
  readonly choice?: TileChoice
  readonly locale?: Locale
}

/** Which choices a command is resolved against: the stored one's device, and the caller's own. */
type ChoiceScope = Pick<TileRequest, 'choiceFrom' | 'ownChoice'>

/**
 * What a tile is drawn for a subject. `reduced` is set when their own primary control was dropped, as
 * they may not run it: the request the tile was read with instead, which a press is resolved against.
 */
type JudgedTile = TileVerdict & { readonly reduced?: TileRequest }

/** The scope of a request, with no key for what is absent. */
function scopeOf(choiceFrom: number | undefined, own: TileChoice | undefined): ChoiceScope {
  return {
    ...(choiceFrom === undefined ? {} : { choiceFrom }),
    ...(own === undefined ? {} : { ownChoice: own }),
  }
}

export function createDeviceTilesProvider(deps: DeviceTilesDeps): IDeviceTilesProvider {
  const linked = createLinkedSet(deps, tileShownByDefault)
  const { actions, log, shownDevices, deviceManager } = linked

  /** The devices already reported below: one line per device for the life of the process. */
  const ignoredStandInSaid = new Set<number>()

  /**
   * A pick or a declared preference left on a device that is not a structural container is not
   * read (`resolveStandInChild`, planning#1524). Said ONCE per device, at debug: the lists are
   * read on every tile request, and a line per read would flood the log.
   */
  const noteIgnoredStandIns = (devices: readonly SectionDevice[]): void => {
    for (const d of devices) {
      if (ignoredStandInSaid.has(d.id)) continue
      const ignored = standInSourcesIgnored(d)
      if (ignored.length === 0) continue
      ignoredStandInSaid.add(d.id)
      deps.logger.debug('primary-child choice ignored — the device is not a container', {
        tags: { deviceId: d.id },
        meta: { type: d.type ?? null, ignored },
      })
    }
  }

  const hero = (): HeroTilesPort => {
    const port = deps.heroLayout()
    if (port === null) throw new Error('hero-layout is not available')
    return port
  }

  /** The subject now; a user that is gone or disabled sees nothing. */
  const requireSubject = async (userId: string): Promise<LinkedSubject> => {
    const subject = await deps.subject(userId)
    if (subject === null) throw new Error('the subject is not an enabled user')
    return subject
  }

  const mayView = (subject: LinkedSubject, userId: string, deviceId: number): boolean =>
    linked.mayView(subject, userId, deviceId, VIEW_PATH)

  /**
   * Whose stored tile choice a read or a run of `deviceId` applies: the container the tile stood in for
   * (`choiceFrom` of the tile the client holds), when the subject may see it, else the device's own.
   * ONE rule for the list, the detail, the run and the denied check, so they cannot disagree.
   */
  const choiceOwnerOf = (
    subject: LinkedSubject,
    userId: string,
    deviceId: number,
    claimed: number | undefined,
  ): number | undefined =>
    claimed === undefined || claimed === deviceId || !mayView(subject, userId, claimed)
      ? undefined
      : claimed

  /** What one device tile is drawn for a non-admin subject, from the calls behind its own controls. */
  const judged = async (
    item: TileRequest,
    tile: DeviceTile,
    subject: LinkedSubject,
    locale: Locale,
  ): Promise<TileVerdict> => {
    const may: MayRun = async (command, value) => {
      try {
        const resolved =
          command.via === 'run'
            ? await hero().resolveTileCall({
                deviceId: item.deviceId,
                ...scopeOf(item.choiceFrom, item.ownChoice),
                action: command.action,
                ...(value === undefined ? {} : { value }),
                locale,
              })
            : await hero().resolveControlCall({
                deviceId: item.deviceId,
                ...scopeOf(item.choiceFrom, item.ownChoice),
                controlId: command.control,
                ...(command.operand === undefined && value === undefined
                  ? {}
                  : { value: command.operand ?? value }),
                locale,
              })
        if (resolved.status !== 'ok') return true
        const path = `${kebabToCamel(resolved.call.cap)}.${resolved.call.method}`
        return linked.mayRun(subject, item.deviceId, path)
      } catch (err) {
        log('warn', item.deviceId, 'a tile call could not be judged — drawn as able', {
          error: errorText(err),
        })
        return true
      }
    }
    const verdict = await restrictTile(tile, may)
    return verdict.kind === 'gated' || item.ownChoice === undefined
      ? verdict
      : { kind: 'drawn', tile: await restrictSecondary(verdict.tile, may) }
  }

  /**
   * The tile with the caller's own choice minus its primary control: the household's primary, or the
   * automatic one, leads, and the rest of their choice still applies.
   */
  const withoutOwnPrimary = async (
    item: TileRequest,
    subject: LinkedSubject,
    locale: Locale,
  ): Promise<JudgedTile> => {
    const { ownChoice: own, ...bare } = item
    const { primaryControl: _denied, ...rest } = own ?? {}
    const reduced: TileRequest = { ...bare, ...scopeOf(item.choiceFrom, chosenOf(rest)) }
    const [tile] = await hero().getTiles({ items: [reduced], locale })
    if (!tile) return { kind: 'gated' }
    const verdict = await judged(reduced, tile, subject, locale)
    return verdict.kind === 'gated' ? verdict : { ...verdict, reduced }
  }

  /**
   * What each tile of `items` is drawn for this subject (planning#1422): the model's own primary call
   * is judged by `mayRun`, the same check `run` applies, and so is every action of an unknown state's
   * pair and of the row (`restrictTile`). A call that cannot be resolved here (it needs a value the
   * tile does not hold) leaves the action drawn as able; `run` still refuses it. Index-aligned.
   *
   * The caller's OWN choice (planning#1543) never opens a tile and never closes one: a tile that is
   * view-only without it stays view-only with it, the other controls it picked are judged one by one,
   * and a primary they may not run is dropped from it (`withoutOwnPrimary`), so it does not take away
   * the primary they may run.
   */
  const verdictsOf = async (
    items: readonly TileRequest[],
    tiles: readonly (DeviceTile | null)[],
    subject: LinkedSubject,
    locale: Locale,
  ): Promise<readonly (JudgedTile | null)[]> => {
    const owned = subject.isAdmin ? [] : items.filter((item) => item.ownChoice !== undefined)
    const plainGated = new Set<TileRequest>()
    if (owned.length > 0) {
      const plain = owned.map(({ ownChoice: _own, ...item }): TileRequest => item)
      const read = await hero().getTiles({ items: plain, locale })
      const verdicts = await verdictsOf(plain, read, subject, locale)
      // A tile that could not be read without the choice proves nothing: view-only.
      owned.forEach((item, i) => {
        if (verdicts[i]?.kind !== 'drawn') plainGated.add(item)
      })
    }
    return Promise.all(
      items.map(async (item, i): Promise<JudgedTile | null> => {
        const tile = tiles[i]
        if (!tile) return null
        if (subject.isAdmin) return { kind: 'drawn', tile }
        if (item.ref.kind !== 'device') return { kind: 'drawn', tile }
        if (plainGated.has(item)) return { kind: 'gated' }
        const verdict = await judged(item, tile, subject, locale)
        return verdict.kind === 'gated' && item.ownChoice?.primaryControl !== undefined
          ? withoutOwnPrimary(item, subject, locale)
          : verdict
      }),
    )
  }

  /**
   * The tiles the hero answers for `items`, in order; an unreadable one is `null` (the hero
   * logged it). A device the subject may not actuate is read again with `canActuate: false`,
   * so a view-only caller is not drawn a control `run` would refuse.
   */
  const tilesOf = async (
    items: readonly TileRequest[],
    locale: Locale | undefined,
    subject: LinkedSubject | null,
  ): Promise<(DeviceTile | null)[]> => {
    if (items.length === 0) return []
    const lang = locale ?? DEFAULT_LOCALE
    const read = await hero().getTiles({ items: [...items], locale: lang })
    if (subject === null) return read
    const verdicts = await verdictsOf(items, read, subject, lang)
    const out = [...read]
    const redo: { item: TileRequest; i: number }[] = []
    items.forEach((item, i) => {
      const verdict = verdicts[i]
      if (verdict?.kind === 'gated') redo.push({ item, i })
      else if (verdict?.kind === 'drawn') out[i] = verdict.tile
    })
    if (redo.length === 0) return out
    const gated = await hero().getTiles({
      items: redo.map(({ item }) => item),
      canActuate: false,
      locale: lang,
    })
    redo.forEach(({ i }, k) => {
      out[i] = gated[k] ?? null
    })
    return out
  }

  /** The operator's own icon of a device, when one was picked; a failed read is no override. */
  const iconOverrideFor = async (deviceId: number): Promise<IconKey | undefined> => {
    try {
      const info = await deviceManager().getDevice({ deviceId })
      return iconOverrideOf(info?.display?.icon)
    } catch (err) {
      log('warn', deviceId, 'a device icon could not be read — the kind icon is used', {
        error: errorText(err),
      })
      return undefined
    }
  }

  /**
   * The hidden-in-notification ids and the stamp of a camera's link record (what a linked
   * action's tile is stamped with, so it reads the same until the links change). Strict, a
   * failed read throws; otherwise it is logged: none hidden.
   */
  const linkRecord = async (
    cameraId: number,
    strict: boolean,
  ): Promise<{
    readonly hidden: ReadonlySet<string>
    readonly stamp: number | undefined
  }> => {
    try {
      const links = await actions().getLinks({ deviceId: cameraId })
      return {
        hidden: new Set(links.notificationHiddenActionIds ?? []),
        stamp: links.updatedAt,
      }
    } catch (err) {
      if (strict) throw err
      log('warn', cameraId, 'the link record could not be read — none hidden, no stamp', {
        error: errorText(err),
      })
      return { hidden: new Set(), stamp: undefined }
    }
  }

  /**
   * For each container among `ids`, the primary child the caller may see, from one read of the
   * slim list. A failed read is logged once and every id keeps its own tile. `getDetail` stays
   * the container's own: only the ROW stands in the primary child.
   */
  const primaryChildrenOf = async (
    ids: readonly number[],
    subject: LinkedSubject,
    userId: string,
  ): Promise<ReadonlyMap<number, StandIn>> => {
    const out = new Map<number, StandIn>()
    if (ids.length === 0) return out
    try {
      const list = deps.deviceList()
      if (list === null) throw new Error('device-manager is not available')
      // One batched read for the whole request: the slim list carries every type.
      const everything = await list.listAll({ projection: 'slim' })
      const seen = everything.filter((d) => isListed(d) && mayView(subject, userId, d.id))
      noteIgnoredStandIns(seen)
      for (const c of containersOf(seen)) {
        if (!ids.includes(c.tile.id) || c.tile.primaryChildId === null) continue
        const own = everything.find((d) => d.id === c.tile.id)
        out.set(c.tile.id, {
          childId: c.tile.primaryChildId,
          name: own?.name,
          icon: iconOverrideOf(own?.display?.icon),
        })
      }
    } catch (err) {
      // Once, not per id: which ids are containers is what could not be read.
      log(
        'warn',
        ids[0] ?? 0,
        'the container primary children could not be read — the plain tiles are used',
        { userId, asked: ids.length, error: errorText(err) },
      )
    }
    return out
  }

  const record = (what: string, caller: CapCaller, run: () => void): void => {
    try {
      run()
    } catch (err) {
      deps.logger.warn('widget watch could not record a read', {
        ...(caller.deviceBinding === undefined ? {} : { tags: { deviceId: caller.deviceBinding } }),
        meta: { read: what, error: errorText(err) },
      })
    }
  }

  /** The tiles of `deviceIds` as `caller` may see them; the one read both `getTiles` and a re-read go through. */
  const readTiles = async (input: {
    readonly caller: CapCaller
    readonly deviceIds: readonly number[]
    readonly locale?: Locale
    /** The caller's own choices, by the id that was ASKED for (planning#1543). */
    readonly choices: ReadonlyMap<number, TileChoice>
  }): Promise<(DeviceTile | null)[]> => {
    const { userId } = input.caller
    let subject: LinkedSubject
    try {
      subject = await requireSubject(userId)
    } catch (err) {
      deps.logger.warn('device tiles read refused — the subject could not be read', {
        meta: { userId, error: errorText(err) },
      })
      throw new Error(UNAVAILABLE)
    }
    // Not visible reads as unknown: one answer, no oracle on which ids exist.
    const visible = [...new Set(input.deviceIds)].filter((id) => mayView(subject, userId, id))
    // A container answers its primary child's tile (planning#1361): one row, one action, the
    // child as its authority. The child must itself be visible; no resolvable primary keeps
    // the container's own tile.
    const standIn = await primaryChildrenOf(visible, subject, userId)
    const targets = visible.map((id) => standIn.get(id)?.childId ?? id)
    const overrides = await Promise.all(
      targets.map((id, i) => standIn.get(visible[i] ?? -1)?.icon ?? iconOverrideFor(id)),
    )
    const items: TileRequest[] = targets.map((id, i) => {
      const iconOverride = overrides[i]
      const container = visible[i]
      return {
        deviceId: id,
        ref: { kind: 'device', deviceId: id },
        authority: id,
        ...(iconOverride === undefined ? {} : { iconOverride }),
        // The tile of a container is its primary child's: the choice is still the container's, the
        // stored one and the caller's own alike.
        ...scopeOf(
          container !== undefined && container !== id ? container : undefined,
          input.choices.get(container ?? id),
        ),
      }
    })
    const raw = await tilesOf(items, input.locale, subject)
    // The row keeps the CONTAINER's name; state, controls and authority are the child's.
    const read = raw.map((tile, i) => {
      const name = standIn.get(visible[i] ?? -1)?.name
      return tile !== null && name !== undefined ? { ...tile, name } : tile
    })
    const byId = new Map<number, DeviceTile | null>()
    visible.forEach((id, i) => byId.set(id, read[i] ?? null))
    return input.deviceIds.map((id) => byId.get(id) ?? null)
  }

  const getTiles: IDeviceTilesProvider['getTiles'] = async (input) => {
    const choices = ownChoicesOf(input.caller, input.choices, input.deviceIds)
    const { caller, deviceIds, locale } = input
    const tiles = await readTiles({ caller, deviceIds, locale, choices })
    // What the phone is about to show; a recording never delays or fails the answer.
    record('tiles', caller, () =>
      deps.watch?.recordTiles(caller, locale, deviceIds, tiles, choices),
    )
    const revision = revisionOf(locale ?? DEFAULT_LOCALE, tiles, choiceMark(choices))
    if (input.ifChangedSince === revision) return { unchanged: true }
    return { unchanged: false, tiles, revision }
  }

  /** The values of `items` for `caller`; the one read both `readValues` and a re-read go through. */
  const readItems = async (input: {
    readonly caller: CapCaller
    readonly items: readonly ReadValueItem[]
  }): Promise<ReadValueResult[]> => {
    const { userId } = input.caller
    let subject: LinkedSubject
    try {
      subject = await requireSubject(userId)
    } catch (err) {
      deps.logger.warn('device value read refused — the subject could not be read', {
        meta: { userId, error: errorText(err) },
      })
      throw new Error(UNAVAILABLE)
    }
    return readWidgetValues(
      {
        deviceManager: deviceManager(),
        mayView: (deviceId) => mayView(subject, userId, deviceId),
        logger: deps.logger,
        isAdmin: subject.isAdmin,
        cluster: deps.clusterMetrics,
        today: deps.todayExtremes,
        caller: input.caller,
      },
      input.items,
    )
  }

  const readValues: IDeviceTilesProvider['readValues'] = async (input) => {
    const items = await readItems(input)
    record('values', input.caller, () => deps.watch?.recordValues(input.caller, input.items, items))
    return { items }
  }

  const clock = deps.clock ?? REAL_CLOCK
  const fleetNow = sharedRead(
    fleetReader(
      { deviceList: deps.deviceList, deviceStates: deps.deviceStates, deviceManager },
      deps.logger,
      clock,
    ),
    clock,
  )

  const systemReads = healthReads({
    ports: deps.health,
    fleet: fleetNow,
    reader: async (userId) => {
      try {
        const subject = await requireSubject(userId)
        return {
          isAdmin: subject.isAdmin,
          sees: (deviceId) => mayView(subject, userId, deviceId),
        }
      } catch (err) {
        deps.logger.warn('system widget read refused — the subject could not be read', {
          meta: { userId, error: errorText(err) },
        })
        throw new Error(UNAVAILABLE)
      }
    },
    catalogLookup: deps.catalogLookup,
    defaultLocale: DEFAULT_LOCALE,
    clock,
    logger: deps.logger,
  })

  const resolveWidgets: IDeviceTilesProvider['resolveWidgets'] = async (input) => {
    const { userId } = input.caller
    if (input.items.length === 0) {
      return { unchanged: false, widgets: [], watch: [], revision: revisionOfPage([], []) }
    }
    const work = async (): Promise<ResolvedPage> => {
      const fleet = await fleetNow()
      // The rights are read after the house: what was taken away meanwhile is not shown.
      const subject = await requireSubject(userId)
      const sees = (deviceId: number): boolean => mayView(subject, userId, deviceId)
      return resolvePage({ fleet, sees, now: clock.now }, input.items)
    }
    try {
      // One limit for all of it: the house, the rights and what the devices offer.
      const { widgets, watch } = await readInTime(work(), clock)
      const revision = revisionOfPage(widgets, watch)
      if (input.ifChangedSince === revision) return { unchanged: true }
      return { unchanged: false, widgets: [...widgets], watch: [...watch], revision }
    } catch (err) {
      deps.logger.warn('automatic lists and computed values failed — a source could not be read', {
        meta: { userId, widgets: input.items.length, error: errorText(err) },
      })
      throw new Error(UNAVAILABLE)
    }
  }

  /**
   * The oscillation of a detail, narrowed to what the subject may run (planning#1407): the per-axis
   * method and the single flag are judged apart, as `restrictTile` judges a row unit. An admin skips it.
   */
  const withOscillationAccess = (
    detail: DeviceDetail,
    deviceId: number,
    subject: LinkedSubject,
  ): DeviceDetail => {
    if (subject.isAdmin) return detail
    return restrictOscillation(detail, {
      axes:
        detail.oscillation === undefined ||
        linked.mayRun(subject, deviceId, 'fanControl.setOscillationAxis'),
      single: linked.mayRun(subject, deviceId, 'fanControl.setOscillating'),
    })
  }

  /**
   * The detail with the members of a group (planning#1696): for a signed-in person or their phone,
   * those they may see that are listed. No member to name, a device that is not a group, any
   * other credential and members that could not be read all leave the field out, so its absence
   * says nothing about devices the caller may not see.
   */
  const withMembers = async (
    detail: DeviceDetail,
    deviceId: number,
    subject: LinkedSubject,
    caller: CapCaller,
  ): Promise<DeviceDetail> => {
    const { userId } = caller
    if (!reachesAsThePerson(caller)) return detail
    if (deps.deviceProvider('group-status', deviceId) === null) return detail
    try {
      const memberIds = await readGroupMemberIds(
        deps,
        deviceId,
        (member) => isListed(member) && mayView(subject, userId, member.id),
      )
      return memberIds === null || memberIds.length === 0 ? detail : { ...detail, memberIds }
    } catch (err) {
      log('warn', deviceId, 'the members of the group could not be read — not listed', {
        userId,
        error: errorText(err),
      })
      return detail
    }
  }

  const getDetail: IDeviceTilesProvider['getDetail'] = async (input) => {
    const { userId } = input.caller
    let subject: LinkedSubject
    try {
      subject = await requireSubject(userId)
    } catch (err) {
      deps.logger.warn('device detail read refused — the subject could not be read', {
        meta: { userId, error: errorText(err) },
      })
      throw new Error(UNAVAILABLE)
    }
    const lang = input.locale ?? DEFAULT_LOCALE
    const { deviceId } = input
    const chosen = ownChoice(input.caller, input.choice)
    // Not visible reads as unknown: the same answer as an id that does not exist.
    let detail: DeviceDetail | null = null
    if (mayView(subject, userId, deviceId)) {
      const choiceFrom = choiceOwnerOf(subject, userId, deviceId, input.choiceFrom)
      const own = scopeOf(choiceFrom, chosen)
      detail = await hero().getDetail({ deviceId, ...own, locale: lang, caller: input.caller })
      if (detail !== null) {
        const item: TileRequest = {
          deviceId,
          ref: { kind: 'device', deviceId },
          authority: deviceId,
          ...own,
        }
        const [verdict] = await verdictsOf([item], [detail.tile], subject, lang)
        if (verdict?.kind === 'gated') {
          detail = await hero().getDetail({
            deviceId,
            ...own,
            canActuate: false,
            locale: lang,
            caller: input.caller,
          })
        } else if (verdict?.kind === 'drawn') {
          detail = { ...detail, tile: verdict.tile }
        }
        if (detail !== null) {
          const drawn = withOscillationAccess(detail, deviceId, subject)
          detail = await withMembers(drawn, deviceId, subject, input.caller)
        }
      }
    }
    const revision = createHash('sha1')
      .update(
        JSON.stringify(
          chosen === undefined
            ? [lang, detail]
            : [lang, detail, choiceMark(new Map([[deviceId, chosen]]))],
        ),
      )
      .digest('base64url')
    if (input.ifChangedSince === revision) return { unchanged: true }
    return { unchanged: false, detail, revision }
  }

  /** The `(cap, path)` pairs a device wires, as the projector keys them. */
  const wiredOf = async (deviceId: number): Promise<ReadonlySet<string>> => {
    const wired = new Set<string>()
    const wireable = await deviceManager().getWireableFields({ deviceId })
    for (const entry of wireable.caps) {
      for (const field of entry.fields) {
        if (field.item !== true) wired.add(wiredKey(entry.cap, field.path))
      }
    }
    return wired
  }

  /** The visible children of a composite, in list order. */
  const partsOf = async (
    deviceId: number,
    subject: LinkedSubject,
    userId: string,
  ): Promise<readonly number[]> => {
    const list = deps.deviceList()
    if (list === null) return []
    const all = await list.listAll({ projection: 'slim' })
    return all
      .filter((d) => d.groupParentId === deviceId && isListed(d) && mayView(subject, userId, d.id))
      .map((d) => d.id)
  }

  const getDeviceDesigns: IDeviceTilesProvider['getDeviceDesigns'] = async (input) => {
    const { userId } = input.caller
    let subject: LinkedSubject
    try {
      subject = await requireSubject(userId)
    } catch (err) {
      deps.logger.warn('device designs read refused — the subject could not be read', {
        meta: { userId, error: errorText(err) },
      })
      throw new Error(UNAVAILABLE)
    }
    const lang = input.locale ?? DEFAULT_LOCALE
    const lookup = deps.catalogLookup(lang)
    const known = input.known ?? {}
    const choices = ownChoicesOf(input.caller, input.choices, input.deviceIds)
    const designs: DeviceDesignEntry[] = []
    const unavailable: number[] = []
    const failed: number[] = []
    await Promise.all(
      [...new Set(input.deviceIds)].map(async (deviceId) => {
        // Not visible reads as unavailable: the answer for an id that does not exist.
        if (!mayView(subject, userId, deviceId)) {
          unavailable.push(deviceId)
          return
        }
        try {
          const choiceFrom = choiceOwnerOf(
            subject,
            userId,
            deviceId,
            input.choiceFrom?.[String(deviceId)],
          )
          const chosen = choices.get(deviceId)
          const own = scopeOf(choiceFrom, chosen)
          let detail = await hero().getDetail({
            deviceId,
            ...own,
            locale: lang,
            caller: input.caller,
          })
          let canActuate = true
          if (detail === null) {
            unavailable.push(deviceId)
            return
          }
          const item: TileRequest = {
            deviceId,
            ref: { kind: 'device', deviceId },
            authority: deviceId,
            ...own,
          }
          const [verdict] = await verdictsOf([item], [detail.tile], subject, lang)
          if (verdict?.kind === 'gated') {
            canActuate = false
            detail = await hero().getDetail({
              deviceId,
              ...own,
              canActuate: false,
              locale: lang,
              caller: input.caller,
            })
            if (detail === null) {
              unavailable.push(deviceId)
              return
            }
          } else if (chosen !== undefined && verdict?.kind === 'drawn') {
            detail = { ...detail, tile: verdict.tile }
          }
          detail = withOscillationAccess(detail, deviceId, subject)
          const composite = levelSpecOf(detail.tile.kind, detail.tile.role)?.parts === true
          const [wired, partIds] = await Promise.all([
            wiredOf(deviceId),
            composite ? partsOf(deviceId, subject, userId) : Promise.resolve<readonly number[]>([]),
          ])
          const { design, commands, controls, look } = projectDeviceDesign({
            deviceId,
            detail,
            wired,
            partIds,
            lookup,
            canActuate,
          })
          // The design is state-free, so this hash moves only with the structure, the words and the
          // commands of THIS device, never with a value, a selection or which way the primary flips.
          // The operator's tile choice that was APPLIED (the container's, when the tile stands in for
          // one) is part of it: a widget installed before the choice must redraw.
          // Only a choice that EXISTS joins the hash: a device without a stored one, asked without an
          // own one, keeps the version it always had.
          const storedChoice = await storedChoiceOf(choiceFrom ?? deviceId)
          const built = [lang, design, commands, controls, look]
          const versioned =
            chosen === undefined
              ? storedChoice === null
                ? built
                : [...built, storedChoice]
              : [...built, storedChoice, choiceMark(new Map([[deviceId, chosen]]))]
          const designVersion = createHash('sha1')
            .update(JSON.stringify(versioned))
            .digest('base64url')
          designs.push(
            known[String(deviceId)] === designVersion
              ? { unchanged: true, deviceId, designVersion }
              : { unchanged: false, deviceId, designVersion, design, commands, controls, look },
          )
        } catch (err) {
          deps.logger.warn('device design could not be built — the device is reported failed', {
            tags: { deviceId },
            meta: { error: errorText(err) },
          })
          failed.push(deviceId)
        }
      }),
    )
    designs.sort((a, b) => a.deviceId - b.deviceId)
    return {
      designs,
      unavailable: unavailable.sort((a, b) => a - b),
      failed: failed.sort((a, b) => a - b),
    }
  }

  /** The stored tile choice of a device; a failed read is no choice (logged). */
  const storedChoiceOf = async (deviceId: number): Promise<TileChoice | null> => {
    try {
      return (await deviceManager().getDevice({ deviceId }))?.tileChoice ?? null
    } catch (err) {
      log('warn', deviceId, 'the stored tile choice could not be read — taken as automatic', {
        error: errorText(err),
      })
      return null
    }
  }

  /** The picker's options for `deviceId`: a container answers from the primary child it stands in. */
  const choiceOptionsOf = async (
    deviceId: number,
    locale: Locale,
    subject: LinkedSubject,
    userId: string,
  ): Promise<ChoiceOptions | null> => {
    const standIn = await primaryChildrenOf([deviceId], subject, userId)
    const modelId = standIn.get(deviceId)?.childId ?? deviceId
    const answer = await hero().getTileChoiceOptions({
      deviceId: modelId,
      ...(modelId === deviceId ? {} : { choiceFrom: deviceId }),
      locale,
    })
    if (answer === null) return null
    const { controlCalls, ...options } = answer
    return { options: { ...options, deviceId }, controlCalls, modelId }
  }

  const getTileChoice: IDeviceTilesProvider['getTileChoice'] = async (input) => {
    const { userId } = input.caller
    const subject = await requireSubject(userId)
    if (!mayView(subject, userId, input.deviceId)) return null
    const lang = input.locale ?? DEFAULT_LOCALE
    return (await choiceOptionsOf(input.deviceId, lang, subject, userId))?.options ?? null
  }

  /**
   * The options at the caller's own level: every value (reading is not acting), and only the controls
   * whose command they may run. None at all when they may not run the primary the tile leads with
   * without their choice: that tile is view-only, and an own choice never opens it.
   */
  const optionsAtLevel = (
    { options, controlCalls, modelId }: ChoiceOptions,
    subject: LinkedSubject,
  ): TileChoiceOptions => {
    if (subject.isAdmin) return options
    const runnable = new Set(
      controlCalls
        .filter(({ calls }) =>
          calls.some((c) => linked.mayRun(subject, modelId, `${kebabToCamel(c.cap)}.${c.method}`)),
        )
        .map((c) => c.id),
    )
    const { stored, stale, automatic } = options
    const chosen = stored?.primaryControl
    const lead =
      chosen !== undefined && !stale.includes(chosen) ? chosen : automatic.primaryControl?.id
    const viewOnly = lead !== undefined && !runnable.has(lead)
    const offered = (id: string): boolean => !viewOnly && runnable.has(id)
    return {
      ...options,
      controls: options.controls.filter((c) => offered(c.id)),
      automatic: {
        ...automatic,
        primaryControl:
          automatic.primaryControl !== null && offered(automatic.primaryControl.id)
            ? automatic.primaryControl
            : null,
        secondaryControls: automatic.secondaryControls.filter(offered),
      },
    }
  }

  const getOwnTileChoiceOptions: IDeviceTilesProvider['getOwnTileChoiceOptions'] = async (
    input,
  ) => {
    const { userId } = input.caller
    const subject = await requireSubject(userId)
    if (!mayView(subject, userId, input.deviceId)) return null
    const lang = input.locale ?? DEFAULT_LOCALE
    const read = await choiceOptionsOf(input.deviceId, lang, subject, userId)
    return read === null ? null : optionsAtLevel(read, subject)
  }

  /** The keys of `patch` the options do not offer for their slot, or that break the choice's own rules. */
  const refusedKeys = (options: TileChoiceOptions, patch: TileChoicePatch): readonly string[] => {
    const refused: string[] = []
    if (
      typeof patch.primaryValue === 'string' &&
      !options.values.some((v) => v.key === patch.primaryValue)
    )
      refused.push(patch.primaryValue)
    if (
      typeof patch.primaryControl === 'string' &&
      !options.controls.some((c) => c.id === patch.primaryControl && c.slots.includes('primary'))
    )
      refused.push(patch.primaryControl)
    const secondary = patch.secondaryControls ?? []
    for (const id of secondary) {
      if (!options.controls.some((c) => c.id === id && c.slots.includes('secondary')))
        refused.push(id)
    }
    const dup = secondary.find((id, i) => secondary.indexOf(id) !== i)
    if (dup !== undefined) refused.push(dup)
    return refused
  }

  const setTileChoice: IDeviceTilesProvider['setTileChoice'] = async (input) => {
    const { userId } = input.caller
    const subject = await requireSubject(userId)
    const lang = input.locale ?? DEFAULT_LOCALE
    const before = mayView(subject, userId, input.deviceId)
      ? await choiceOptionsOf(input.deviceId, lang, subject, userId)
      : null
    if (before === null) throw new Error(`device ${input.deviceId} is not available`)
    const { options } = before
    const refused = refusedKeys(options, input.choice)
    if (refused.length > 0)
      throw new Error(
        `tile choice refused: unknown key(s) ${refused.map((k) => `'${k}'`).join(', ')}`,
      )
    if ((input.choice.secondaryControls?.length ?? 0) > TILE_SECONDARY_MAX)
      throw new Error(`tile choice refused: at most ${TILE_SECONDARY_MAX} other controls`)
    const next = applyTileChoicePatch(options.stored, input.choice)
    await deviceManager().setTileChoice({ deviceId: input.deviceId, tileChoice: next })
    const after = await choiceOptionsOf(input.deviceId, lang, subject, userId)
    if (after === null) throw new Error(`device ${input.deviceId} is not available`)
    return after.options
  }

  const getCameraTiles: IDeviceTilesProvider['getCameraTiles'] = async (input) => {
    const cameraId = input.deviceId
    const { userId } = input.caller
    const includeHidden = input.includeHidden === true
    let linkedActions: readonly LinkedActionInfo[]
    let hiddenActions: ReadonlySet<string>
    let visible: readonly ShownDevice[]
    let subject: LinkedSubject
    let linkStamp: number | undefined
    try {
      subject = await requireSubject(userId)
      linkedActions = await actions().listForCamera({ deviceId: cameraId })
      const links = await linkRecord(cameraId, includeHidden)
      hiddenActions = links.hidden
      linkStamp = links.stamp
      const { shown } = await shownDevices(cameraId, includeHidden)
      visible = shown.filter((d) => mayView(subject, userId, d.linked.deviceId))
    } catch (err) {
      log('warn', cameraId, 'camera tiles failed — a source could not be read', {
        userId,
        error: errorText(err),
      })
      throw new Error(UNAVAILABLE)
    }
    const items: TileRequest[] = []
    for (const action of linkedActions) {
      const hidden = hiddenActions.has(action.id)
      if (hidden && !includeHidden) continue
      items.push({
        deviceId: cameraId,
        ref: { kind: 'action', actionId: action.id },
        authority: cameraId,
        action: {
          name: action.name,
          needsInput: (action.variables ?? []).length > 0,
          ...(linkStamp === undefined ? {} : { at: linkStamp }),
        },
        ...(includeHidden ? { notification: { shown: !hidden, byDefault: true } } : {}),
      })
    }
    for (const device of visible) {
      const iconOverride = iconOverrideOf(device.info.display?.icon)
      items.push({
        deviceId: device.linked.deviceId,
        ref: { kind: 'device', deviceId: device.linked.deviceId },
        authority: cameraId,
        ...(iconOverride === undefined ? {} : { iconOverride }),
        ...(includeHidden ? { notification: device.notification } : {}),
      })
    }
    const read = await tilesOf(items, input.locale, subject)
    const tiles = read.filter((t): t is DeviceTile => t !== null)
    const revision = revisionOf(input.locale ?? DEFAULT_LOCALE, tiles)
    log('info', cameraId, 'camera tiles listed', {
      userId,
      asked: items.length,
      tiles: tiles.length,
    })
    if (input.ifChangedSince === revision) return { unchanged: true }
    return { unchanged: false, tiles, revision }
  }

  /** The devices already reported below: one line per device for the life of the process. */
  const unnamedSourceSaid = new Set<number>()

  /** The add-on names cannot be read, and it was said: clients poll the sections, so once per outage. */
  let namesOutageSaid = false
  const noteNamesOutage = (message: string, error?: string): void => {
    if (namesOutageSaid) return
    namesOutageSaid = true
    deps.logger.warn(message, error === undefined ? undefined : { meta: { error } })
  }

  /**
   * The add-ons `visible` comes from, by name (planning#1547). `undefined` = the names could not be
   * read: absent, never an empty list. A device whose add-on has no name (it is not installed any
   * more) is in no source: the package id is never shown in its place.
   */
  const sourcesOf = (visible: readonly SectionDevice[]): TileSource[] | undefined => {
    let names: ReadonlyMap<string, string>
    try {
      names = deps.addonNames()
    } catch (err) {
      noteNamesOutage(
        'the add-on names could not be read — the device sources are absent',
        errorText(err),
      )
      return undefined
    }
    if (names.size === 0) {
      noteNamesOutage('no add-on has a name yet — the device sources are absent')
      return undefined
    }
    namesOutageSaid = false
    const byAddon = new Map<string, TileSource>()
    for (const d of visible) {
      const id = d.addonId
      const name = id === undefined ? undefined : names.get(id)
      if (id === undefined || name === undefined) {
        if (unnamedSourceSaid.has(d.id)) continue
        unnamedSourceSaid.add(d.id)
        deps.logger.debug('a device has no named add-on — it is in no source', {
          tags: { deviceId: d.id },
          meta: { addonId: id ?? null },
        })
        continue
      }
      byAddon.set(id, { id, name, deviceIds: [...(byAddon.get(id)?.deviceIds ?? []), d.id] })
    }
    return [...byAddon.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    )
  }

  const listSections: IDeviceTilesProvider['listSections'] = async (input) => {
    const { userId } = input.caller
    let subject: LinkedSubject
    let everything: readonly SectionDevice[]
    let areas: readonly Area[]
    try {
      subject = await requireSubject(userId)
      const list = deps.deviceList()
      if (list === null) throw new Error('device-manager is not available')
      everything = await list.listAll({ projection: 'slim' })
      areas = await list.listAreas()
    } catch (err) {
      deps.logger.warn('device sections failed — a source could not be read', {
        meta: { userId, error: errorText(err) },
      })
      throw new Error(UNAVAILABLE)
    }
    const visible = everything.filter((d) => isListed(d) && mayView(subject, userId, d.id))
    noteIgnoredStandIns(visible)
    const containers = containersOf(visible)
    const folded = new Set(containers.flatMap((c) => c.tile.childIds))
    const areaOf = new Map(containers.map((c) => [c.tile.id, c.areaId]))
    const listed = visible
      .filter((d) => !folded.has(d.id))
      .map((d) => (areaOf.has(d.id) ? { ...d, areaId: areaOf.get(d.id) } : d))
    // A room is an AREA (planning#961). A device is listed under its OWN area only — the room
    // the operator put it in — never under that area's ancestors; an unassigned device, or one
    // whose area is not in the tree, is in no room.
    const locations = roomsOf(listed, areas)
    const sources = sourcesOf(visible)
    const sections: TileSections = {
      cameras: listed.filter((d) => d.isCamera).map((d) => d.id),
      devices: listed.filter((d) => !d.isCamera).map((d) => d.id),
      locations,
      containers: containers.map((c) => c.tile),
      ...(sources === undefined ? {} : { sources }),
      // `locations` leaves the folded children out; here each is under the area IT sits in.
      childLocations: roomsOf(
        visible.filter((d) => folded.has(d.id)),
        areas,
      ),
    }
    return sections
  }

  const refuse = (
    deviceId: number,
    reason: TileRunRefusal,
    why: string,
    meta: Readonly<Record<string, unknown>>,
  ): TileRunResult => {
    log('info', deviceId, `device tile refused — ${why}`, { reason, ...meta })
    return { status: 'refused', reason }
  }

  /**
   * The tile of what was just run, read again; `null` when it could not be read. The hero read
   * serves the EFFECTIVE slice, so the value the hub holds for the command (D1061) is already in
   * this tile the instant the run returns: the result shows the commanded state, not the one
   * before it. A two-state action (`commanded`) is `pending` only when the tile still offers it
   * as its primary, which means the hub holds nothing for that command and the device has not
   * reported yet: the client re-reads. A `moving` tile is pending as well.
   */
  const settled = async (
    request: TileRequest,
    locale: Locale | undefined,
    subject: LinkedSubject | null,
    commanded?: string,
  ): Promise<TileRunResult> => {
    let tile: DeviceTile | null = null
    try {
      tile = (await tilesOf([request], locale, subject))[0] ?? null
    } catch (err) {
      log('warn', request.deviceId, 'the tile could not be read after the command', {
        error: errorText(err),
      })
    }
    const unchanged =
      commanded !== undefined && TWO_STATE_OPPOSITE[commanded] !== undefined
        ? tile?.primary?.id === commanded
        : false
    return {
      status: 'ok',
      tile,
      pending: tile?.state === 'moving' || unchanged,
    }
  }

  /**
   * A two-state action the tile no longer offers because the device is ALREADY in the commanded
   * state (the tile's primary is the opposite action): answered ok, nothing run. Any other
   * action the tile does not offer stays `stale`.
   */
  const alreadySatisfied = async (
    request: TileRequest,
    locale: Locale | undefined,
    subject: LinkedSubject | null,
    action: string,
  ): Promise<TileRunResult | null> => {
    const opposite = TWO_STATE_OPPOSITE[action]
    if (opposite === undefined) return null
    let tile: DeviceTile | null = null
    try {
      tile = (await tilesOf([request], locale, subject))[0] ?? null
    } catch (err) {
      log('warn', request.deviceId, 'the tile could not be read to judge a stale action', {
        error: errorText(err),
      })
      return null
    }
    if (tile === null || tile.primary?.id !== opposite) return null
    if (!(SATISFIED_STATES[action] ?? []).includes(tile.state)) return null
    // Trusts the hero read model: a lock unlocked by hand while the cache says locked answers
    // ok here, and the client re-reads the same model anyway.
    log('info', request.deviceId, 'device tile action already satisfied — nothing run', {
      targetDeviceId: request.deviceId,
      action,
      state: tile.state,
    })
    return { status: 'ok', tile, pending: false }
  }

  const runAction = async (
    cameraId: number,
    actionId: string,
    input: RunInput,
  ): Promise<TileRunResult> => {
    const { caller } = input
    if (input.action !== 'run') {
      return refuse(cameraId, 'stale', 'a linked action offers only run', {
        actionId,
      })
    }
    let found: LinkedActionInfo | undefined
    let stamp: number | undefined
    try {
      const record = await linkRecord(cameraId, false)
      const hidden = record.hidden
      stamp = record.stamp
      found = hidden.has(actionId)
        ? undefined
        : (await actions().listForCamera({ deviceId: cameraId })).find((a) => a.id === actionId)
    } catch (err) {
      return refuse(cameraId, 'unavailable', 'the camera links could not be read', {
        actionId,
        error: errorText(err),
      })
    }
    if (found === undefined) {
      return refuse(cameraId, 'not-linked', 'the action is not linked to this camera', {
        actionId,
        userId: caller.userId,
      })
    }
    try {
      const result = await actions().run({
        actionId,
        deviceId: cameraId,
        caller,
      })
      if (result.outcome !== 'ran' && result.outcome !== 'started') {
        return refuse(cameraId, 'unavailable', `the action did not run (${result.outcome})`, {
          actionId,
          runId: result.runId,
        })
      }
      log('info', cameraId, 'device tile ran an action', {
        actionId,
        runId: result.runId,
        userId: caller.userId,
      })
    } catch (err) {
      const code = actionErrorCode(err)
      const reason: TileRunRefusal =
        code === 'not-linked'
          ? 'not-linked'
          : code === 'template-scope'
            ? 'no-access'
            : 'unavailable'
      return refuse(cameraId, reason, 'the action was refused', {
        actionId,
        userId: caller.userId,
        error: errorText(err),
      })
    }
    return settled(
      {
        deviceId: cameraId,
        ref: { kind: 'action', actionId },
        authority: cameraId,
        action: {
          name: found.name,
          needsInput: (found.variables ?? []).length > 0,
          ...(stamp === undefined ? {} : { at: stamp }),
        },
      },
      input.locale,
      null,
    )
  }

  /** The device a device tile is about, when it is reachable from `authority` by this caller's route. */
  const targetOf = async (
    authority: number,
    targetId: number,
    caller: CapCaller,
  ): Promise<
    | { readonly ok: true; readonly iconOverride: IconKey | undefined }
    | { readonly ok: false; readonly result: TileRunResult }
  > => {
    if (authority === targetId) {
      return { ok: true, iconOverride: await iconOverrideFor(targetId) }
    }
    try {
      const set = await shownDevices(authority)
      if (set.unreadable.has(targetId)) {
        return {
          ok: false,
          result: refuse(authority, 'unavailable', 'the device could not be read', {
            targetDeviceId: targetId,
          }),
        }
      }
      const device = set.shown.find((d) => d.linked.deviceId === targetId)
      if (device === undefined) {
        return {
          ok: false,
          result: refuse(authority, 'not-linked', 'the device is not linked to this camera', {
            targetDeviceId: targetId,
            userId: caller.userId,
          }),
        }
      }
      return {
        ok: true,
        iconOverride: iconOverrideOf(device.info.display?.icon),
      }
    } catch (err) {
      return {
        ok: false,
        result: refuse(authority, 'unavailable', 'the linked devices could not be read', {
          targetDeviceId: targetId,
          error: errorText(err),
        }),
      }
    }
  }

  /** The scope the tile was drawn with when their own primary was dropped from it; `null` = it was not. */
  const drawnScope = async (
    deviceId: number,
    scope: ChoiceScope,
    subject: LinkedSubject,
    locale: Locale,
  ): Promise<ChoiceScope | null> => {
    if (subject.isAdmin || scope.ownChoice?.primaryControl === undefined) return null
    const item: TileRequest = {
      deviceId,
      ref: { kind: 'device', deviceId },
      authority: deviceId,
      ...scope,
    }
    const read = await hero().getTiles({ items: [item], locale })
    const [verdict] = await verdictsOf([item], read, subject, locale)
    const reduced = verdict?.reduced
    return reduced === undefined ? null : scopeOf(reduced.choiceFrom, reduced.ownChoice)
  }

  /**
   * The ONE guarded run of a device command: the target's reach, the subject, the model's own
   * call (`resolve`), the run right, the phone lock, the observed command, the settled tile.
   * `what` names the thing run in the log.
   */
  const runResolved = async (
    authority: number,
    targetId: number,
    input: RunCommon,
    what: string,
    resolve: (scope: ChoiceScope) => Promise<Awaited<ReturnType<HeroTilesPort['resolveTileCall']>>>,
    tileAction?: string,
  ): Promise<TileRunResult> => {
    const { caller } = input
    const target = await targetOf(authority, targetId, caller)
    if (!target.ok) return target.result
    let subject: LinkedSubject | null
    try {
      subject = await deps.subject(caller.userId)
    } catch (err) {
      return refuse(authority, 'unavailable', 'the subject could not be read', {
        targetDeviceId: targetId,
        userId: caller.userId,
        error: errorText(err),
      })
    }
    if (subject === null || !mayView(subject, caller.userId, targetId)) {
      return refuse(authority, 'no-access', 'the subject may not see the device', {
        targetDeviceId: targetId,
        userId: caller.userId,
      })
    }
    const choiceFrom = choiceOwnerOf(subject, caller.userId, targetId, input.choiceFrom)
    const scope = scopeOf(choiceFrom, ownChoice(input.caller, input.choice))
    let resolved: Awaited<ReturnType<HeroTilesPort['resolveTileCall']>>
    try {
      resolved = await resolve(scope)
      if (
        resolved.status === 'refused' &&
        resolved.reason === 'stale' &&
        tileAction !== undefined
      ) {
        // The tile they hold may lead with another primary than the one they chose and may not run.
        const drawn = await drawnScope(targetId, scope, subject, input.locale ?? DEFAULT_LOCALE)
        if (drawn !== null) resolved = await resolve(drawn)
      }
    } catch (err) {
      return refuse(authority, 'unavailable', 'the action could not be resolved', {
        targetDeviceId: targetId,
        error: errorText(err),
      })
    }
    if (resolved.status === 'refused') {
      if (resolved.reason === 'stale' && tileAction !== undefined) {
        const noop = await alreadySatisfied(
          {
            deviceId: targetId,
            ref: { kind: 'device', deviceId: targetId },
            authority,
            ...scope,
            ...(target.iconOverride === undefined ? {} : { iconOverride: target.iconOverride }),
          },
          input.locale,
          subject,
          tileAction,
        )
        if (noop !== null) return noop
      }
      return refuse(authority, resolved.reason, 'the tile does not take this', {
        targetDeviceId: targetId,
        action: what,
      })
    }
    const { call } = resolved
    if (!linked.mayRun(subject, targetId, `${kebabToCamel(call.cap)}.${call.method}`)) {
      return refuse(authority, 'no-access', 'the subject may not run this on the device', {
        targetDeviceId: targetId,
        action: what,
        userId: caller.userId,
      })
    }
    // A phone extension's tap on a GUARDED tile, or on a guarded CALL (a lock or alarm control
    // a plain device exposes), is allowed only when it states the phone was unlocked
    // (planning#1285, #1282).
    if (
      caller.deviceBinding !== undefined &&
      input.unlocked !== true &&
      (resolved.tile.guarded || callGuarded(call))
    ) {
      return refuse(authority, 'phone-locked', 'a guarded tile or call needs the phone unlocked', {
        targetDeviceId: targetId,
        action: what,
        userId: caller.userId,
      })
    }
    // The same seams the hub tRPC mount runs a device command through (D1022, D1062).
    const ran = await linked.runDeviceCommand({
      targetId,
      cap: call.cap,
      method: call.method,
      callArgs: call.args ?? {},
      userId: caller.userId,
      subject,
    })
    if (ran.status === 'no-provider') {
      return refuse(authority, 'unavailable', 'no provider serves the action', {
        targetDeviceId: targetId,
        cap: call.cap,
        method: call.method,
      })
    }
    if (ran.status === 'failed') {
      const reason = COMMAND_REFUSALS.get(ran.code ?? '') ?? 'unavailable'
      return refuse(authority, reason, 'the device command failed', {
        targetDeviceId: targetId,
        action: what,
        error: ran.error,
      })
    }
    // A provider that REFUSES by value must not read as success (planning#1407): the per-axis write
    // answers `refused` with a reason, and a tile that repaints unchanged would hide it.
    if (call.cap === 'fan-control' && call.method === 'setOscillationAxis') {
      const answer = FanOscillationAxisResultSchema.safeParse(ran.result)
      if (answer.success && answer.data.status === 'refused') {
        const { reason, field, detail, applied } = answer.data
        log('warn', targetId, 'fan oscillation refused by the provider', {
          reason,
          field,
          detail,
          applied,
          action: what,
        })
        return {
          status: 'refused',
          reason: reason === 'out-of-range' ? 'invalid-value' : 'unavailable',
        }
      }
    }
    const result = await settled(
      {
        deviceId: targetId,
        ref: { kind: 'device', deviceId: targetId },
        authority,
        ...scope,
        ...(target.iconOverride === undefined ? {} : { iconOverride: target.iconOverride }),
      },
      input.locale,
      subject,
      tileAction,
    )
    // The state the tile showed right after the run: tells a command the device ignored from a
    // tile the client failed to repaint (planning#1389).
    log('info', authority, 'device tile ran a device command', {
      targetDeviceId: targetId,
      action: what,
      userId: caller.userId,
      state: result.status === 'ok' ? (result.tile?.state ?? null) : null,
      pending: result.status === 'ok' ? result.pending : null,
    })
    return result
  }

  const runDevice = (
    authority: number,
    targetId: number,
    input: RunInput,
  ): Promise<TileRunResult> =>
    runResolved(
      authority,
      targetId,
      input,
      input.action,
      (scope) =>
        hero().resolveTileCall({
          deviceId: targetId,
          ...scope,
          action: input.action,
          ...(input.value === undefined ? {} : { value: input.value }),
          locale: input.locale ?? DEFAULT_LOCALE,
        }),
      input.action,
    )

  const runControl: IDeviceTilesProvider['runControl'] = async (input) =>
    runResolved(input.deviceId, input.deviceId, input, `control:${input.controlId}`, (scope) =>
      hero().resolveControlCall({
        deviceId: input.deviceId,
        ...scope,
        controlId: input.controlId,
        ...(input.value === undefined ? {} : { value: input.value }),
        locale: input.locale ?? DEFAULT_LOCALE,
      }),
    )

  const run: IDeviceTilesProvider['run'] = async (input) =>
    input.ref.kind === 'action'
      ? runAction(input.deviceId, input.ref.actionId, input)
      : runDevice(input.deviceId, input.ref.deviceId, input)

  /** The caller as the library judges it; `null` = not an enabled user. */
  const libraryActor = async (caller: CapCaller): Promise<LibraryActor | null> => {
    try {
      const subject = await deps.subject(caller.userId)
      if (subject === null) return null
      return {
        userId: caller.userId,
        name: subject.username,
        isAdmin: subject.isAdmin,
      }
    } catch (err) {
      deps.logger.warn('widget library refused — the subject could not be read', {
        meta: { userId: caller.userId, error: errorText(err) },
      })
      return null
    }
  }
  const UNAVAILABLE_ENTRY: WidgetLibraryResult = {
    status: 'refused',
    reason: 'unavailable',
  }

  const listSharedDesigns: IDeviceTilesProvider['listSharedDesigns'] = async (input) => {
    if ((await libraryActor(input.caller)) === null) throw new Error(UNAVAILABLE)
    return deps.widgetLibrary.list()
  }

  const listPresets: IDeviceTilesProvider['listPresets'] = async (input) => {
    const actor = await libraryActor(input.caller)
    if (actor === null) throw new Error(UNAVAILABLE)
    return { presets: widgetPresetsFor({ locale: input.locale, isAdmin: actor.isAdmin }) }
  }

  const publishDesign: IDeviceTilesProvider['publishDesign'] = async (input) => {
    const actor = await libraryActor(input.caller)
    if (actor === null) return UNAVAILABLE_ENTRY
    return deps.widgetLibrary.publish(actor, input.design, input.replaceId)
  }

  const unpublishDesign: IDeviceTilesProvider['unpublishDesign'] = async (input) => {
    const actor = await libraryActor(input.caller)
    if (actor === null) return UNAVAILABLE_ENTRY
    return deps.widgetLibrary.unpublish(actor, input.id)
  }

  // A preset is the caller's own: the store answers by the caller's id, so another user's is
  // invisible. A read that failed throws (never `null`: a widget keeps its last layout).
  const listGridPresets: IDeviceTilesProvider['listGridPresets'] = async (input) => ({
    presets: [...(await deps.gridPresets.list(input.caller.userId))],
  })
  const getGridPreset: IDeviceTilesProvider['getGridPreset'] = async (input) => ({
    preset: await deps.gridPresets.get(input.caller.userId, input.id),
  })
  const saveGridPreset: IDeviceTilesProvider['saveGridPreset'] = async (input) => {
    const { userId } = input.caller
    // The same visibility getDeviceDesigns applies; a subject that cannot be read is an error.
    const subject = await requireSubject(userId)
    return deps.gridPresets.save(userId, input.preset, (deviceId) =>
      mayView(subject, userId, deviceId),
    )
  }
  const deleteGridPreset: IDeviceTilesProvider['deleteGridPreset'] = async (input) => ({
    deleted: await deps.gridPresets.remove(input.caller.userId, input.id),
  })

  // A re-read goes through the same reads, as the same caller, and is never recorded itself.
  deps.watch?.bindReader({
    tiles: (caller, deviceIds, locale, choices) =>
      readTiles({ caller, deviceIds, locale, choices }),
    values: (caller, items) => readItems({ caller, items }),
  })

  return {
    listGridPresets,
    getGridPreset,
    saveGridPreset,
    deleteGridPreset,
    listSharedDesigns,
    listPresets,
    publishDesign,
    unpublishDesign,
    getTiles,
    getTileChoice,
    getOwnTileChoiceOptions,
    setTileChoice,
    readValues,
    resolveWidgets,
    ...systemReads,
    getDetail,
    getDeviceDesigns,
    getCameraTiles,
    listSections,
    run,
    runControl,
  }
}
