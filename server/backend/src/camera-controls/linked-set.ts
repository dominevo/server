/**
 * The linked set of a camera, shared by `camera-controls` (planning#1173) and
 * `device-tiles` (planning#1282): which devices and actions a camera links, which
 * of them the operator keeps out of the notification, who may see a device, and the
 * one way a device command is run on a person's behalf.
 *
 * Every gate lives here once: the ownership gate (planning#946, `isOwnedDeviceVisible`),
 * `view` for a person who is not an admin, and the observed command with the
 * subject as a `token` actor (D1022, D1062). A provider on top adds only what it
 * ANSWERS with; it never re-implements who may see or run what.
 */
import {
  ActionError,
  normalizeTokenScopes,
  readErrorI18n,
  type CameraControlNotification,
  type CapCaller,
  type DeviceDisplayOverride,
  type TileChoice,
  type IScopedLogger,
  type ReadingQuantity,
  type RoleDisplayDefault,
  type IUserManagementProvider,
  type LinkedDevice,
  type Area,
  type UserScope,
} from '@dominevo/types'
import {
  checkScopeAccess,
  isOwnedDeviceVisible,
  runObservedCommand,
  type CommandObserver,
  type DeviceScopeLookup,
} from '@dominevo/server/system'

/** The slice of a device-scope cap provider a command is called through. */
export type DeviceCommandTarget = Readonly<Record<string, unknown>>

/** The subject of a pass, read fresh: admin bit and the rows that decide a command. */
export interface LinkedSubject {
  readonly username: string
  readonly isAdmin: boolean
  readonly scopes: readonly UserScope[]
}

/** What the provider reads of a linked device. The real `device-manager` answers a superset. */
export interface ShownDeviceInfo {
  /** Feature TAGS (display hints), never cap names: caps come from `getBindings`. */
  readonly features: readonly string[]
  readonly disabled: boolean
  /** The `DeviceType`: the last step of the icon. */
  readonly type: string
  /**
   * Whether the device is reachable now. Absent = not told, which is never read as online: an
   * offline device's last temperatures are not current (D393).
   */
  readonly online?: boolean | undefined
  readonly display?: DeviceDisplayOverride | undefined
  /** What the provider stored once at adopt: the quantity of a `device`-quantity reading. */
  readonly sourceInfo?: { readonly quantity?: ReadingQuantity | undefined } | undefined
  /** The device tree parent: a camera's own accessories are its children. */
  readonly parentDeviceId?: number | null | undefined
  /** The semantic `DeviceRole` of an accessory, when its provider set one. */
  readonly role?: string | null | undefined
  /** What the operator chose for the device's tile (planning#1420). */
  readonly tileChoice?: TileChoice | undefined
}

/** The slice of `device-manager` this provider calls. */
export interface DeviceManagerPort {
  getLinkedDevices(input: {
    deviceId: number
  }): Promise<{ readonly devices: readonly LinkedDevice[] }>
  getDevice(input: { deviceId: number }): Promise<ShownDeviceInfo | null>
  /** Store (or clear) the operator's tile choice of a device. */
  setTileChoice(input: { deviceId: number; tileChoice: TileChoice | null }): Promise<void>
  /** The operator's per-role display defaults: the icon level the admin's rows read too. */
  getRoleDisplayDefaults(input: Record<string, never>): Promise<{
    readonly defaults: Readonly<Record<string, RoleDisplayDefault>>
  }>
  /** One call for many devices; a device the answer omits was not read. */
  getBindingsBatch(input: { deviceIds: number[] }): Promise<
    readonly {
      readonly deviceId: number
      readonly entries: readonly { readonly capName: string }[]
    }[]
  >
  /** The caps bound to a device (D12): the only source of what it can do. */
  getBindings(input: {
    deviceId: number
  }): Promise<{ readonly entries: readonly { readonly capName: string }[] }>
  getDeviceStatusAggregate(input: {
    deviceId: number
    caps: string[]
  }): Promise<Readonly<Record<string, unknown>>>
  /** One round-trip for many devices; keyed by device id as a string. A cap that could not be read is `null`. */
  getDeviceStatusAggregateBatch(input: {
    deviceIds: number[]
    caps: string[]
  }): Promise<Readonly<Record<string, Readonly<Record<string, unknown>>>>>
  /** The status fields of the caps bound to a device, with the quantity each declares. */
  getWireableFields(input: { deviceId: number }): Promise<{
    readonly caps: readonly {
      readonly cap: string
      readonly fields: readonly {
        readonly path: string
        /** A field of one item of an item-array cap: not a scalar a read may name. */
        readonly item?: boolean | undefined
        readonly quantity?: ReadingQuantity | undefined
      }[]
    }[]
  }>
}

/** The slice of `device-manager` the sections of a small surface are built from. */
export interface DeviceListPort {
  listAll(input: { projection: 'slim' }): Promise<readonly SectionDevice[]>
  /** The area tree (planning#961): a room is an area, its name and icon live on the record. */
  listAreas(): Promise<readonly Area[]>
}

/** What a section is built from: the identity and place of a device. */
export interface SectionDevice {
  readonly id: number
  /** The addon that owns the device (a merged device: the owner of the merged one). */
  readonly addonId?: string | undefined
  readonly name: string
  readonly isCamera: boolean
  readonly disabled: boolean
  /** The area the device sits in; `null`/absent = unassigned. */
  readonly areaId?: string | null | undefined
  readonly display?: { readonly hidden?: boolean; readonly icon?: string } | undefined
  /** Reachable now. Absent = not told, which is never read as online (D393). */
  readonly online?: boolean | undefined
  /** The `DeviceType`; a `container` groups its children. Columns the slim listing carries. */
  readonly type?: string | undefined
  readonly parentDeviceId?: number | null | undefined
  /** The parent the device is LISTED under, computed by `device-manager` (`null` = top-level). */
  readonly groupParentId?: number | null | undefined
  readonly stableId?: string | undefined
  readonly role?: string | null | undefined
  /** A container's own pick and declared preference (`resolveContainerPrimaryChild`). */
  readonly primaryChildEntityId?: string | null | undefined
  readonly primaryChildPreference?: readonly string[] | null | undefined
}

/** What the provider reads of a camera's linked action. */
export interface LinkedActionInfo {
  readonly id: string
  readonly name: string
  readonly variables?: readonly unknown[] | undefined
}

/** The slice of `actions` this provider calls. */
export interface ActionsPort {
  listForCamera(input: { deviceId: number }): Promise<readonly LinkedActionInfo[]>
  /** In-process the cap's admin gate does not apply: the provider reads the hidden ids it needs. */
  getLinks(input: { deviceId: number }): Promise<{
    readonly notificationHiddenActionIds?: readonly string[] | undefined
    /** The stamp of the link record: it moves when the links do. */
    readonly updatedAt?: number | undefined
  }>
  run(input: { actionId: string; deviceId: number; caller: CapCaller }): Promise<{
    readonly outcome: string
    readonly runId: string
    readonly message?: string | undefined
  }>
}

/** The device command a follow-up is about (the state-refresh hook of the hub, D1062). */
export interface DeviceCommandFollowUpTarget {
  readonly deviceId: number
  readonly capName: string
  readonly method: string
}

/** Runs once the provider's call settled; never throws. */
export type DeviceCommandFollowUp = (
  target: DeviceCommandFollowUpTarget,
  outcome: 'ok' | 'failed',
) => Promise<void>

/** What a linked-set pass reads of the hub. */
export interface LinkedSetDeps {
  /** Resolved per call: the provider may register after this one. `null` = not there (a refusal, never an empty list). */
  readonly deviceManager: () => DeviceManagerPort | null
  readonly actions: () => ActionsPort | null
  /** The provider serving `cap` on `deviceId` (D13), or `null`. */
  readonly deviceProvider: (cap: string, deviceId: number) => DeviceCommandTarget | null
  /**
   * The subject user now, or `null` when it is not an enabled user (fail closed).
   * A read that FAILS throws: that is not "no such user" (D315).
   */
  readonly subject: (userId: string) => Promise<LinkedSubject | null>
  readonly lookup?: DeviceScopeLookup
  /** The hub's command observer (D1022); absent on a node that audits nothing. */
  readonly commandObserver?: CommandObserver
  readonly commandFollowUp?: DeviceCommandFollowUp
  readonly logger: IScopedLogger
}

/** The user rows the subject lookup reads. */
export function subjectLookup(
  users: Pick<IUserManagementProvider, 'listUsers'>,
): (userId: string) => Promise<LinkedSubject | null> {
  return async (userId) => {
    if (userId === '') return null
    const user = (await users.listUsers()).find((u) => u.id === userId)
    if (user === undefined || user.disabled === true) return null
    return {
      username: user.username,
      isAdmin: user.isAdmin,
      scopes: normalizeTokenScopes(user.scopes),
    }
  }
}

/** The shown linked devices of a camera and the ones whose read failed. */
export interface ShownSet {
  readonly shown: readonly ShownDevice[]
  readonly unreadable: ReadonlySet<number>
}

/** A linked device that is shown: not disabled, not hidden by the operator. */
export interface ShownDevice {
  readonly linked: LinkedDevice
  /** What `getDevice` answered: the icon reads its type, role and display override. */
  readonly info: ShownDeviceInfo
  /** The operator's role icon defaults by role; empty when none are set or they could not be read. */
  readonly roleIcons: Readonly<Record<string, string | undefined>>
  /** The cap names bound to the device (`getBindings`), never its feature tags. */
  readonly caps: readonly string[]
  /** Whether the notification shows it, and whether it would without the operator's choice. */
  readonly notification: CameraControlNotification
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The typed code a flattened or live `ActionError` carries, when it has one. */
export function actionErrorCode(err: unknown): string | null {
  if (err instanceof ActionError) return err.code
  const match = /^\[([a-z-]+)\]/.exec(errorText(err))
  return match?.[1] ?? null
}

/** What the default of "in the notification" reads of a linked device. */
export interface DefaultShownInput {
  readonly cameraId: number
  /** The cap names bound to the device. */
  readonly caps: readonly string[]
  readonly info: ShownDeviceInfo
}

export function createLinkedSet(
  deps: LinkedSetDeps,
  defaultShown: (input: DefaultShownInput) => boolean,
) {
  const deviceManager = (): DeviceManagerPort => {
    const port = deps.deviceManager()
    if (port === null) throw new Error('device-manager is not available')
    return port
  }
  const actions = (): ActionsPort => {
    const port = deps.actions()
    if (port === null) throw new Error('actions is not available')
    return port
  }
  const log = (
    level: 'info' | 'warn',
    cameraId: number,
    message: string,
    meta: Readonly<Record<string, unknown>>,
  ): void => {
    deps.logger[level](message, { tags: { deviceId: cameraId }, meta })
  }

  /**
   * The bound cap names per device (D12): one batch read; a failed batch falls back
   * to one read per device. A device absent from the result was not read.
   */
  const readBoundCaps = async (
    deviceIds: readonly number[],
    cameraId: number,
  ): Promise<ReadonlyMap<number, readonly string[]>> => {
    const out = new Map<number, readonly string[]>()
    if (deviceIds.length === 0) return out
    try {
      const rows = await deviceManager().getBindingsBatch({
        deviceIds: [...deviceIds],
      })
      for (const row of rows)
        out.set(
          row.deviceId,
          row.entries.map((e) => e.capName),
        )
      return out
    } catch (err) {
      log('warn', cameraId, 'the bindings batch failed — reading per device', {
        error: errorText(err),
      })
    }
    for (const deviceId of deviceIds) {
      try {
        const row = await deviceManager().getBindings({ deviceId })
        out.set(
          deviceId,
          row.entries.map((e) => e.capName),
        )
      } catch (err) {
        log('warn', deviceId, 'a linked device bindings could not be read', {
          cameraId,
          error: errorText(err),
        })
      }
    }
    return out
  }

  /** The operator's role icon defaults; a failed read is the built-in icons, logged, never a failed list. */
  const readRoleIcons = async (
    cameraId: number,
  ): Promise<Readonly<Record<string, string | undefined>>> => {
    try {
      const { defaults } = await deviceManager().getRoleDisplayDefaults({})
      return Object.fromEntries(Object.entries(defaults).map(([role, d]) => [role, d.icon]))
    } catch (err) {
      log('warn', cameraId, 'the role icon defaults could not be read — built-in icons used', {
        error: errorText(err),
      })
      return {}
    }
  }

  /**
   * The camera's shown linked devices; throws when the set cannot be read. One
   * device whose own read fails is dropped (warn, tagged by that device) and named
   * in `unreadable`, so a run on it says `unavailable` rather than `not-linked`.
   */
  const shownDevices = async (cameraId: number, includeHidden = false): Promise<ShownSet> => {
    const { devices } = await deviceManager().getLinkedDevices({
      deviceId: cameraId,
    })
    const unreadable = new Set<number>()
    const candidates: { linked: LinkedDevice; info: ShownDeviceInfo }[] = []
    for (const linked of devices) {
      if (linked.deviceId === cameraId) continue
      let info: ShownDeviceInfo | null
      try {
        info = await deviceManager().getDevice({ deviceId: linked.deviceId })
      } catch (err) {
        unreadable.add(linked.deviceId)
        log('warn', linked.deviceId, 'a linked device could not be read — left out', {
          cameraId,
          error: errorText(err),
        })
        continue
      }
      if (info === null || info.disabled || info.display?.hidden === true) continue
      candidates.push({ linked, info })
    }
    const capsOf = await readBoundCaps(
      candidates.map((c) => c.linked.deviceId),
      cameraId,
    )
    const roleIcons = candidates.length === 0 ? {} : await readRoleIcons(cameraId)
    const shown: ShownDevice[] = []
    for (const { linked, info } of candidates) {
      const caps = capsOf.get(linked.deviceId)
      if (caps === undefined) {
        unreadable.add(linked.deviceId)
        log('warn', linked.deviceId, 'a linked device bindings could not be read — left out', {
          cameraId,
        })
        continue
      }
      // "Show in notification": the operator's explicit choice, else the default of the device.
      const choice = linked.notificationOverride
      const byDefault = defaultShown({ cameraId, caps, info })
      const shownInNotification = choice === 'show' || (choice !== 'hide' && byDefault)
      if (!shownInNotification && !includeHidden) continue
      shown.push({
        linked,
        info,
        roleIcons,
        caps,
        notification: { shown: shownInNotification, byDefault },
      })
    }
    return { shown, unreadable }
  }

  /**
   * The linked actions the operator keeps out of the notification. A one-shot path never gates on
   * a fallible read (D49): unless `strict` (the editor, which must not show a false "shown"), a
   * failed read is logged and the set is empty.
   */
  const hiddenActionIds = async (
    cameraId: number,
    strict: boolean,
  ): Promise<ReadonlySet<string>> => {
    try {
      const links = await actions().getLinks({ deviceId: cameraId })
      return new Set(links.notificationHiddenActionIds ?? [])
    } catch (err) {
      if (strict) throw err
      log(
        'warn',
        cameraId,
        'the hidden-in-notification action list could not be read — none hidden',
        {
          error: errorText(err),
        },
      )
      return new Set()
    }
  }

  /**
   * May this subject see the device at all: the ownership gate first (an owned device is its
   * owner's, its grantees' and an admin's, whatever the scopes say), then `view` for anyone who
   * is not an admin. `viewPath` is the `<cap>.<method>` whose access decides it; `null` = none.
   */
  const mayView = (
    subject: LinkedSubject,
    userId: string,
    targetId: number,
    viewPath: string | null,
  ): boolean => {
    if (isOwnedDeviceVisible(userId, subject.isAdmin, targetId, deps.lookup) === false) return false
    if (subject.isAdmin) return true
    if (viewPath === null) return false
    return checkScopeAccess(subject.scopes, viewPath, { deviceId: targetId }, deps.lookup).ok
  }

  /** May this subject run `<cap>.<method>` on the device (an admin always may). */
  const mayRun = (subject: LinkedSubject, targetId: number, capPath: string): boolean =>
    subject.isAdmin ||
    checkScopeAccess(subject.scopes, capPath, { deviceId: targetId }, deps.lookup).ok

  /**
   * Runs one device command as the subject through the seams the hub tRPC mount uses (D1022,
   * D1062), then follows it up. `no-provider` = nothing serves the cap on the device; `failed` =
   * the command threw (the cause is in `error`).
   */
  const runDeviceCommand = async (input: {
    readonly targetId: number
    readonly cap: string
    readonly method: string
    readonly callArgs: Readonly<Record<string, unknown>>
    readonly userId: string
    readonly subject: LinkedSubject
  }): Promise<
    | { readonly status: 'ok'; readonly result: unknown }
    | { readonly status: 'no-provider' }
    /** `code`: the coded reason the provider threw with; null when it gave none. */
    | { readonly status: 'failed'; readonly error: string; readonly code: string | null }
  > => {
    const { targetId, cap, method } = input
    const provider = deps.deviceProvider(cap, targetId)
    const call: unknown = provider === null ? undefined : provider[method]
    if (typeof call !== 'function') return { status: 'no-provider' }
    const args = { deviceId: targetId, ...input.callArgs }
    const target: DeviceCommandFollowUpTarget = { deviceId: targetId, capName: cap, method }
    let result: unknown
    try {
      result = await runObservedCommand(
        deps.commandObserver,
        {
          capName: cap,
          method,
          args,
          actor: {
            kind: 'user',
            userId: input.userId,
            username: input.subject.username,
            credential: 'token',
          },
        },
        () => Reflect.apply(call, provider, [args]),
      )
    } catch (err) {
      await deps.commandFollowUp?.(target, 'failed')
      return { status: 'failed', error: errorText(err), code: readErrorI18n(err)?.code ?? null }
    }
    await deps.commandFollowUp?.(target, 'ok')
    // The provider's own answer travels back: a method that REFUSES by value (not by throwing) must
    // not read as success to the caller that knows its result shape.
    return { status: 'ok', result }
  }

  return {
    deviceManager,
    actions,
    log,
    shownDevices,
    hiddenActionIds,
    mayView,
    mayRun,
    runDeviceCommand,
  }
}

/** The linked set: what a provider on top of it calls. */
export type LinkedSet = ReturnType<typeof createLinkedSet>
