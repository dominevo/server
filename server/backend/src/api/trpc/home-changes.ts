/**
 * The ports of `home-change` over the caps the hub mounts (planning#1665, D1294). Every read and every
 * command is the person's own call of the method that owns it, through its own gates. One read is the
 * hub's: what a device IS. The row of a person who sees only some devices leaves its role out, and a
 * garage door has to stay one for them too.
 */
import type { ActionEntry, IScopedLogger } from '@dominevo/types'
import { DEFAULT_CATALOG_LANG, METHOD_ACCESS_MAP, switchRefusesSetState } from '@dominevo/types'
import { authorize } from '@dominevo/server/system'
import { isPlainPower } from '../../core/home-change/change-guards.js'
import { createHomeChangeProvider } from '../../core/home-change/home-change.provider.js'
import type { PendingChanges } from '../../core/home-change/pending-changes.js'
import type {
  ChangeCall,
  ChangePorts,
  DeviceFacts,
  FactsOf,
  RunnableAction,
} from '../../core/home-change/ports.js'
import { roomsOf } from '../../core/home-read/home-devices.js'
import type { HomeArea, HomeDevice, HomeReads } from '../../core/home-read/ports.js'
import { authorizeProcedureFor, authPrincipalOf } from './device-access.js'
import type { mountAllCaps } from './generated-cap-mounts.js'
import { resolveInvoker } from './procedure-invoker.js'
import { createMeshTrpcContext, type TrpcContext } from './trpc.context.js'
import { createCallerFactory, trpcRouter } from './trpc.middleware.js'

export type ChangeCaps = Pick<
  ReturnType<typeof mountAllCaps>,
  | 'deviceManager'
  | 'switch'
  | 'cover'
  | 'climateControl'
  | 'scriptRunner'
  | 'automationControl'
  | 'actions'
>

/** What `DeviceFacts` is made of. */
type FactRow = Pick<
  HomeDevice,
  'id' | 'name' | 'type' | 'role' | 'areaId' | 'location' | 'parentDeviceId' | 'absorbed'
>

/** The methods asked beside the reads of `home-read`, on a caller that already IS somebody. */
export interface ChangeCaller {
  readonly deviceManager: {
    listAll(input: { projection: 'slim'; deviceIds: number[] }): Promise<readonly FactRow[]>
    listAreas(): Promise<readonly HomeArea[]>
  }
  readonly switch: { getOptions(input: { deviceId: number }): Promise<unknown> }
  readonly actions: {
    list(input: Record<string, never>): Promise<readonly ActionEntry[]>
    listForCamera(input: { deviceId: number }): Promise<readonly ActionEntry[]>
  }
}

/** The caps a change reads and commands, as whoever `ctx` is: nothing else of the hub is in reach here. */
export function changeCallerThrough(caps: ChangeCaps, ctx: TrpcContext): ChangeCaller {
  const { deviceManager, cover, climateControl, scriptRunner, automationControl, actions } = caps
  const asked = trpcRouter({
    deviceManager,
    switch: caps.switch,
    cover,
    climateControl,
    scriptRunner,
    automationControl,
    actions,
  })
  return createCallerFactory(asked)(ctx)
}

/** A person who is no administrator reaches an Action through a camera: so many are asked at once. */
const CAMERAS_AT_ONCE = 8

/** Whether `ctx` may make the call: the gate of the router, asked before anything is shown. */
export function mayCall(ctx: TrpcContext, { method, input }: ChangeCall): boolean {
  const { user } = ctx
  const gate = METHOD_ACCESS_MAP[method]
  if (user === null || gate === undefined) return false
  if (!authorizeProcedureFor(user, method, input, ctx.deviceScopeLookup).ok) return false
  return (
    !gate.adminGate ||
    authorize(authPrincipalOf(user, user.scopes ?? []), { kind: 'admin-tier', path: method }).ok
  )
}

/** What the devices are, read as the hub. */
export async function factsAsHub(
  callerAs: (ctx: TrpcContext) => ChangeCaller,
  deviceIds: readonly number[],
): Promise<FactsOf> {
  if (deviceIds.length === 0) return new Map()
  const { deviceManager } = callerAs(createMeshTrpcContext())
  const rowsOf = async (ids: readonly number[]): Promise<readonly FactRow[]> =>
    ids.length === 0 ? [] : deviceManager.listAll({ projection: 'slim', deviceIds: [...ids] })
  const [rows, areas] = await Promise.all([rowsOf(deviceIds), deviceManager.listAreas()])
  const parentIds = rows.flatMap(({ parentDeviceId }) => parentDeviceId ?? [])
  const parents = await rowsOf([...new Set(parentIds)])
  const parentNames = new Map(parents.map(({ id, name }) => [id, name]))
  const roomOf = roomsOf([...rows, ...parents], areas)
  return new Map(
    rows.map((row): [number, DeviceFacts] => {
      const { id, type, role, name, absorbed } = row
      const parentName = parentNames.get(row.parentDeviceId ?? -1) ?? null
      const { areaId, location } = absorbed ?? row
      const alsoCalled =
        absorbed === undefined
          ? []
          : [absorbed.name, roomOf({ ...row, areaId, location })].filter((text) => text !== null)
      return [id, { type, role: role ?? null, name, room: roomOf(row), parentName, alsoCalled }]
    }),
  )
}

/** The lamps and plain switches among these that this person may switch where they stand on a card. */
export async function switchableBy(
  ctx: TrpcContext,
  callerAs: (ctx: TrpcContext) => ChangeCaller,
  deviceIds: readonly number[],
): Promise<ReadonlySet<number>> {
  const allowed = deviceIds.filter((deviceId) =>
    [true, false].every((on) =>
      mayCall(ctx, { method: 'switch.setState', input: { deviceId, on } }),
    ),
  )
  const facts = await factsAsHub(callerAs, allowed)
  const plain = allowed.filter((id) => isPlainPower(facts.get(id)))
  const settable = await Promise.all(
    plain.map(async (deviceId) => {
      const options = await callerAs(ctx)
        .switch.getOptions({ deviceId })
        .catch(() => undefined)
      return !switchRefusesSetState(options)
    }),
  )
  return new Set(plain.filter((_, at) => settable[at] === true))
}

async function actionsOf(caller: ChangeCaller, ctx: TrpcContext, reads: HomeReads) {
  if (ctx.user?.isAdmin === true) {
    const all = await caller.actions.list({})
    // one whose stored steps cannot be read would be shown as "its steps are not known": it does not run
    return all
      .filter(({ unreadable }) => unreadable === undefined)
      .map((action): RunnableAction => ({ action, cameraId: null }))
  }
  const cameras = (await reads.devices()).filter(({ isCamera, disabled }) => isCamera && !disabled)
  const found = new Map<string, RunnableAction>()
  for (let at = 0; at < cameras.length; at += CAMERAS_AT_ONCE) {
    const some = await Promise.all(
      cameras.slice(at, at + CAMERAS_AT_ONCE).map(async ({ id }) => ({
        id,
        actions: await caller.actions.listForCamera({ deviceId: id }).catch(() => []),
      })),
    )
    for (const { id, actions } of some) {
      for (const action of actions) {
        if (!found.has(action.id)) found.set(action.id, { action, cameraId: id })
      }
    }
  }
  return [...found.values()]
}

export function changePortsFor(
  ctx: TrpcContext,
  reads: HomeReads,
  callerAs: (ctx: TrpcContext) => ChangeCaller,
): ChangePorts {
  const caller = callerAs(ctx)
  return {
    reads,
    lang: ctx.lang ?? DEFAULT_CATALOG_LANG,
    facts: (deviceIds) => factsAsHub(callerAs, deviceIds),
    may: (call) => mayCall(ctx, call),
    // Most switches have no such method: that says nothing against setting them.
    switchOptions: (deviceId) =>
      caller.switch.getOptions({ deviceId }).then(
        (options) => options,
        () => undefined,
      ),
    actions: () => actionsOf(caller, ctx, reads),
    make: async ({ method, input }) => {
      // Set here and nowhere else: what is done says who, and that it was through the assistant.
      const invoke = resolveInvoker(callerAs({ ...ctx, via: 'assistant' }), method)
      if (invoke === null) throw new Error(`${method} is not served`)
      const result = await invoke({ ...input })
      if (method === 'actions.run' && !actionStarted(result)) throw new Error('It did not run')
    },
  }
}

/** An Action that was skipped or refused by its own rules did not change anything. */
function actionStarted(result: unknown): boolean {
  if (result === null || typeof result !== 'object') return false
  const outcome: unknown = Reflect.get(result, 'outcome')
  return outcome === 'started' || outcome === 'ran'
}

export function homeChangeProviderFor(
  ctx: TrpcContext,
  reads: HomeReads,
  deps: {
    readonly callerAs: (ctx: TrpcContext) => ChangeCaller
    readonly pending: PendingChanges
    readonly logger: IScopedLogger
  },
) {
  const { user } = ctx
  return createHomeChangeProvider({
    ports: changePortsFor(ctx, reads, deps.callerAs),
    pending: deps.pending,
    logger: deps.logger,
    // Without a request it is something that answers for the person, such as their chat: it proposes.
    person:
      user?.interactive === true ? { userId: user.id, inPerson: ctx.req !== undefined } : null,
  })
}
