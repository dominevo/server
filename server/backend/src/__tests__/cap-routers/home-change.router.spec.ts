/**
 * `home-change` commands the hub AS THE PERSON who confirms (planning#1665, D1294): through the live
 * routers of the caps that own the devices, with their own gates, and marked for the audit.
 *
 * Disarm checks: `mayCall` always true -> a lamp of somebody else is proposed; the calls made with the
 * hub's context -> they are nobody's in the audit; the facts read as the person -> the garage door is a
 * plain cover for whoever is not told its role; the areas or the parents left out of the facts;
 * `absorbed` left out of the facts; `via` left out; `interactive` not asked.
 */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import {
  type ActionEntry,
  ActionEntrySchema,
  DeviceRole,
  DeviceType,
  type GrantItem,
  type HomeProposal,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  type ChangeCaller,
  homeChangeProviderFor,
  switchableBy,
} from '../../api/trpc/home-changes.js'
import type { AuthenticatedAgent, TrpcContext } from '../../api/trpc/trpc.context.js'
import { createPendingChanges } from '../../core/home-change/pending-changes.js'
import { device, madeUpHome } from '../../core/home-read/__tests__/made-up-home.js'
import { quiet } from '../../core/home-change/__tests__/made-up-changes.js'
import { installPolicy, removePolicy } from '../feature-policy-fixture.js'
import { buildMountedCapRouterForTest, makeCtx } from './harness.js'

const LAMP = 1
const OTHER_LAMP = 2
const GARAGE = 3
const CAMERA = 4
const SCRIPT = 5
const RELAY = 6
const RELAY_BOX = 7
const GATE_CHANNEL = 8
const GATE_BOX = 9
const GATE_BOARD = 10
const GARAGE_BOARD = 11
const FLEET = [
  device(LAMP, 'Her lamp', DeviceType.Light, null),
  device(OTHER_LAMP, 'Other lamp', DeviceType.Light, null),
  device(GARAGE, 'Car port', DeviceType.Cover, null, { role: DeviceRole.CoverGarage }),
  device(CAMERA, 'Her camera', DeviceType.Camera, null),
  device(SCRIPT, 'Good night', DeviceType.Script, null),
  device(RELAY, 'Channel', DeviceType.Switch, null, { parentDeviceId: RELAY_BOX }),
  device(RELAY_BOX, 'Relay', DeviceType.Generic, 'a-garage'),
  device(GATE_CHANNEL, 'Output', DeviceType.Switch, null, { parentDeviceId: GATE_BOX }),
  device(GATE_BOX, 'Gate', DeviceType.Generic, null),
  // Two boards that became their only relay: the name and the room of the relay went with it.
  device(GATE_BOARD, 'Board 10', DeviceType.Switch, null, {
    absorbed: { name: 'Gate', location: null, areaId: null },
  }),
  device(GARAGE_BOARD, 'Board 11', DeviceType.Switch, null, {
    absorbed: { name: 'Channel 1', location: null, areaId: 'a-garage' },
  }),
]
const ACTION: ActionEntry = {
  id: 'internal:film',
  name: 'Film',
  addonId: 'core-blocks',
  source: 'internal',
  readOnly: false,
  steps: [{ kind: 'wait', seconds: 1 }],
  status: { isRunning: false, lastRunAt: null, lastError: null },
}

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: (id) => FLEET.find((one) => one.id === id)?.type ?? null,
  getLocation: () => null,
}

const Rows = z.array(
  z.object({
    id: z.number(),
    name: z.string(),
    type: z.enum(DeviceType),
    role: z.enum(DeviceRole).nullable().optional(),
    areaId: z.string().nullable(),
    location: z.string().nullable(),
    parentDeviceId: z.number().nullable(),
    absorbed: z
      .object({
        name: z.string(),
        location: z.string().nullable(),
        areaId: z.string().nullable(),
      })
      .optional(),
  }),
)
const Areas = z.array(z.object({ id: z.string(), name: z.string() }))

function world() {
  const done: { method: string; input: unknown; user: string | undefined; via: unknown }[] = []
  const doing = (method: string, ctx: TrpcContext) => async (input: unknown) => {
    done.push({ method, input, user: ctx.user?.id, via: ctx.via })
  }
  const mounted = {
    deviceManager: buildMountedCapRouterForTest('device-manager', () => ({
      listAll: async ({ deviceIds }: { readonly deviceIds?: readonly number[] }) =>
        FLEET.filter(({ id }) => deviceIds?.includes(id) ?? true),
      listAreas: async () => [
        { id: 'a-garage', name: 'Garage', parentId: null, icon: null, order: 0 },
      ],
    })),
    switch: buildMountedCapRouterForTest('switch', (ctx) => ({
      setState: doing('switch.setState', ctx),
      getOptions: async () => ({ supportsSetState: true, supportsPowerCycle: false }),
    })),
    cover: buildMountedCapRouterForTest('cover', (ctx) => ({ open: doing('cover.open', ctx) })),
    scriptRunner: buildMountedCapRouterForTest('script-runner', (ctx) => ({
      run: doing('scriptRunner.run', ctx),
    })),
    actions: buildMountedCapRouterForTest('actions', (ctx) => ({
      list: async () => [ACTION],
      listForCamera: async () => [ACTION],
      run: async (input: unknown) => {
        await doing('actions.run', ctx)(input)
        return { runId: 'r', outcome: 'started' }
      },
    })),
  }
  const callerAs = (ctx: TrpcContext): ChangeCaller => {
    const { deviceManager, actions, ...rest } = mounted
    const of = {
      deviceManager: deviceManager.createCaller(ctx),
      actions: actions.createCaller(ctx),
      switch: rest.switch.createCaller(ctx),
    }
    // What the commands reach is found by name, as in the hub.
    const caller = {
      cover: rest.cover.createCaller(ctx),
      scriptRunner: rest.scriptRunner.createCaller(ctx),
      deviceManager: {
        listAll: async (input: unknown) => Rows.parse(await of.deviceManager['listAll']?.(input)),
        listAreas: async () => Areas.parse(await of.deviceManager['listAreas']?.()),
      },
      switch: {
        ...pick(of.switch, 'setState'),
        getOptions: async (input: unknown) => of.switch['getOptions']?.(input),
      },
      actions: {
        ...pick(of.actions, 'run'),
        list: async (input: unknown) =>
          z.array(ActionEntrySchema).parse(await of.actions['list']?.(input)),
        listForCamera: async (input: unknown) =>
          z.array(ActionEntrySchema).parse(await of.actions['listForCamera']?.(input)),
      },
    }
    return caller
  }
  const pending = createPendingChanges()
  const homeOf = () =>
    madeUpHome({
      // As the row of a person who sees only some devices: without the role.
      devices: async () => FLEET.map(({ role: _role, absorbed: _absorbed, ...row }) => row),
      areas: async () => [],
      devicesWith: async () => FLEET.map(({ id }) => id),
      statuses: async () => ({}),
    })
  const contextOf = (items: GrantItem[], over: Partial<AuthenticatedAgent> = {}): TrpcContext => ({
    ...makeCtx('user', { interactive: true, scopes: [{ type: 'grants', items }], ...over }),
    deviceScopeLookup: lookup,
    deviceFleet: () => FLEET,
  })
  return {
    done,
    callerAs,
    contextOf,
    as: (ctx: TrpcContext) =>
      homeChangeProviderFor(ctx, homeOf(), { callerAs, pending, logger: quiet }),
  }
}
/** The caller is a recursive proxy: one method of it, by name. */
function pick(caller: Record<string, (input?: unknown) => unknown>, name: string) {
  return { [name]: (input: unknown) => caller[name]?.(input) }
}

const HERS: GrantItem[] = [
  LAMP,
  GARAGE,
  CAMERA,
  SCRIPT,
  RELAY,
  GATE_CHANNEL,
  GATE_BOARD,
  GARAGE_BOARD,
].map((deviceId) => ({ kind: 'device', deviceId }))
const why = (proposal: HomeProposal) =>
  proposal.status === 'not_proposed' ? proposal.reason : proposal.status
const tokenOf = (proposal: HomeProposal) => {
  if (proposal.status !== 'proposed') throw new Error(proposal.hint)
  return proposal.token
}

beforeEach(async () => {
  await installPolicy()
})
afterEach(() => removePolicy())

describe('a change for a person', () => {
  it('is made as that person, once they confirm, and says it was through the assistant', async () => {
    const { as, contextOf, done } = world()
    const ctx = contextOf(HERS)
    const token = tokenOf(await as(ctx).power({ on: true, name: 'her lamp' }))
    expect(done).toEqual([])
    expect(await as(ctx).answer({ token, confirm: true })).toMatchObject({ end: 'done' })
    expect(done).toEqual([
      {
        method: 'switch.setState',
        input: { deviceId: LAMP, on: true },
        user: ctx.user?.id,
        via: 'assistant',
      },
    ])
  })

  it('is proposed only for what they may command', async () => {
    const { as, contextOf } = world()
    expect(why(await as(contextOf(HERS)).power({ on: true, name: 'other lamp' }))).toBe(
      'not_allowed',
    )
    expect(why(await as(contextOf(HERS)).run({ name: 'good night' }))).toBe('not_allowed')
  })

  it('is refused by the device’s own gate when the right was taken away meanwhile', async () => {
    const { as, contextOf, done } = world()
    const token = tokenOf(await as(contextOf(HERS)).power({ on: true, name: 'her lamp' }))
    expect(await as(contextOf([])).answer({ token, confirm: true })).toMatchObject({
      end: 'refused',
      failed: [{ name: 'Her lamp', reason: 'refused' }],
    })
    expect(done).toEqual([])
  })

  it('leaves a garage door in their hands though nothing tells them it is one', async () => {
    const { as, contextOf } = world()
    expect(why(await as(contextOf(HERS)).cover({ position: 100, name: 'car port' }))).toBe(
      'by_hand',
    )
  })

  it('leaves the relay of a garage in their hands, by the room of what it belongs to', async () => {
    const { as, contextOf } = world()
    expect(why(await as(contextOf(HERS)).power({ on: true, name: 'channel' }))).toBe('by_hand')
  })

  it('leaves the output of a gate in their hands, by the name of what it belongs to', async () => {
    const { as, contextOf } = world()
    expect(why(await as(contextOf(HERS)).power({ on: true, name: 'output' }))).toBe('by_hand')
  })

  it('leaves a board that became the relay of a gate or a garage in their hands, by what the relay was', async () => {
    const { as, contextOf } = world()
    expect(why(await as(contextOf(HERS)).power({ on: true, name: 'board 10' }))).toBe('by_hand')
    expect(why(await as(contextOf(HERS)).power({ on: true, name: 'board 11' }))).toBe('by_hand')
  })

  it('runs an Action through the camera that links it, and a script for an administrator', async () => {
    const { as, contextOf, done } = world()
    const ctx = contextOf(HERS)
    await as(ctx).answer({ token: tokenOf(await as(ctx).run({ name: 'film' })), confirm: true })
    const admin = contextOf([], { isAdmin: true, scopes: ['*'] })
    const token = tokenOf(await as(admin).run({ name: 'good night' }))
    await as(admin).answer({ token, confirm: true })
    expect(done).toMatchObject([
      { method: 'actions.run', input: { actionId: ACTION.id, deviceId: CAMERA } },
      { method: 'scriptRunner.run', input: { deviceId: SCRIPT }, via: 'assistant' },
    ])
  })
})

describe('who has a card to answer', () => {
  it('is a person: not a token, an addon or another node', async () => {
    const { as, contextOf } = world()
    const token = contextOf(HERS, { interactive: false, isApiKey: true })
    const others: TrpcContext[] = [token, { user: null }]
    for (const ctx of others) {
      await expect(as(ctx).power({ on: true, name: 'her lamp' })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }
  })

  it('and their own session: what answers for them only proposes', async () => {
    const { as, contextOf, done } = world()
    const { req: _req, ...chat } = contextOf(HERS)
    const token = tokenOf(await as(chat).power({ on: true, name: 'her lamp' }))
    await expect(as(chat).answer({ token, confirm: true })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    expect(done).toEqual([])
  })
})

it('a card has a live switch only on the lamps and plugs this person may switch', async () => {
  const { callerAs, contextOf } = world()
  const all = FLEET.map(({ id }) => id)
  expect([...(await switchableBy(contextOf(HERS), callerAs, all))]).toEqual([LAMP])
})
