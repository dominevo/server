/**
 * `mcp.functionsFor` / `mcp.callFor` (planning#1665): an addon of the hub reads as the PERSON it is
 * answering, with the light functions and nothing more.
 *
 * Disarm checks: `assertHubItself` emptied; the toolset or the effect dropped from `functionsOf`;
 * `declared()` built at every call, or never again; `callableBy` asked once; `withoutBlanks` gone;
 * the call made with the hub's context instead of the person's; an error's own words answered.
 */
import {
  type GrantItem,
  type HomeChangeSaid,
  type McpToolDecl,
  METHOD_MCP_TOOLS,
} from '@dominevo/types'
import { TRPCError } from '@trpc/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { createPersonTickets } from '../../../auth/person-tickets.js'
import {
  type AuthenticatedAgent,
  createMeshTrpcContext,
  type TrpcContext,
} from '../../trpc/trpc.context.js'
import { createCallerFactory, protectedProcedure, trpcRouter } from '../../trpc/trpc.middleware.js'
import { createMcpToolsRouter } from '../mcp-tools.router.js'

const TOOLS: Readonly<Record<string, McpToolDecl>> = {
  'homeRead.devices': { tool: 'home_devices', effect: 'read', toolset: 'ops', data: 'home' },
  'homeRead.calendar': {
    tool: 'home_calendar',
    effect: 'read',
    toolset: 'ops',
    data: 'personal',
  },
  'homeRead.energy': { tool: 'home_energy', effect: 'read', toolset: 'ops', data: 'home' },
  // A command that says it is light, and a read of another set: neither is for a conversation.
  'homeRead.weather': { tool: 'home_change', effect: 'write', toolset: 'ops', data: 'home' },
  'homeRead.events': { tool: 'ops_read', effect: 'read', toolset: 'ops' },
  'homeRead.batteries': {
    tool: 'home_picture',
    effect: 'read',
    toolset: 'ops',
    data: 'home',
    appOnly: true,
  },
  'homeRead.active': { tool: 'home_switch', effect: 'propose', toolset: 'ops', data: 'home' },
}

const CHANGE: HomeChangeSaid = {
  action: 'turn_off',
  value: null,
  names: [],
  became: 'declined',
  failed: [],
}

const person = (id: string, items: GrantItem[]): AuthenticatedAgent => ({
  id,
  username: id,
  isAdmin: false,
  permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
  isApiKey: false,
  interactive: true,
  userDelegated: true,
  scopes: [{ type: 'grants', items }],
})
const ann = person('u-ann', [{ kind: 'feature', featureId: 'calendars.view', effect: 'grant' }])
/** May not read the calendars. */
const bob = person('u-bob', [{ kind: 'feature', featureId: 'calendars.view', effect: 'revoke' }])

function world() {
  const holder: { procedures: Readonly<Record<string, unknown>> } = { procedures: {} }
  const tickets = createPersonTickets()
  let wrote = 0
  const app = trpcRouter({
    homeRead: trpcRouter({
      devices: protectedProcedure
        .input(z.object({ room: z.string().max(5).optional() }))
        .query(({ ctx, input }) => ({ asked: ctx.user.id, room: input.room ?? null })),
      calendar: protectedProcedure.input(z.object({ day: z.string() })).query(() => 'events'),
      energy: protectedProcedure.input(z.object({})).query(() => {
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'the address of the meter' })
      }),
      weather: protectedProcedure.input(z.object({})).mutation(() => {
        wrote += 1
      }),
      events: protectedProcedure.input(z.object({})).query(() => 'ops'),
      active: protectedProcedure.input(z.object({})).mutation(() => 'a card'),
      batteries: protectedProcedure.input(z.object({})).query(() => 'a picture card'),
    }),
    mcp: createMcpToolsRouter(
      () => holder.procedures,
      {
        tickets,
        callerAs: (ctx): unknown => createCallerFactory(app)(ctx),
        changesOf: (userId) => [{ ...CHANGE, names: [userId] }],
      },
      TOOLS,
    ),
  })
  let listed = 0
  holder.procedures = new Proxy(app._def.procedures, {
    ownKeys: (all) => {
      listed += 1
      return Reflect.ownKeys(all)
    },
  })
  const as = (ctx: TrpcContext) => createCallerFactory(app)(ctx).mcp
  return {
    as,
    hub: as(createMeshTrpcContext()),
    ticketOf: (user: AuthenticatedAgent) => tickets.mint(user.id, async () => ({ user })),
    wrote: () => wrote,
    /** How often the methods of the hub were walked through. */
    listed: () => listed,
    /** The hub starts to serve other methods. */
    serve: (names: readonly string[]) => {
      holder.procedures = Object.fromEntries(
        Object.entries(app._def.procedures).filter(([path]) => names.includes(path)),
      )
    },
  }
}

beforeEach(async () => {
  await installPolicy()
})
afterEach(() => removePolicy())

const call = (ticket: string, tool: string, input: unknown = {}) => ({ ticket, tool, input })

describe('the functions a person may use', () => {
  it('are the light reads that person may call, each with the data it holds', async () => {
    const { hub, ticketOf } = world()
    const annSees = await hub.functionsFor({ ticket: ticketOf(ann).ticket })
    expect(annSees).toMatchObject({
      status: 'ok',
      tools: [
        { tool: 'home_calendar', data: 'personal' },
        { tool: 'home_devices', data: 'home' },
        { tool: 'home_energy', data: 'home' },
        { tool: 'home_picture', data: 'home' },
        { tool: 'home_switch', effect: 'propose' },
      ],
      // What became of the last changes proposed to her, and to nobody else.
      changes: [{ names: ['u-ann'], became: 'declined' }],
    })
    const bobSees = await hub.functionsFor({ ticket: ticketOf(bob).ticket })
    expect(bobSees).toMatchObject({
      status: 'ok',
      tools: [
        { tool: 'home_devices' },
        { tool: 'home_energy' },
        { tool: 'home_picture' },
        { tool: 'home_switch' },
      ],
    })
  })

  it('a proposal is offered to a person’s assistant alone: the list of tools leaves it out', async () => {
    const { as, hub, ticketOf } = world()
    const listed = await as({ user: ann }).listTools()
    expect(listed.tools.map(({ tool }) => tool)).not.toContain('home_switch')
    expect(await hub.callFor(call(ticketOf(ann).ticket, 'home_switch'))).toEqual({
      status: 'ok',
      result: 'a card',
    })
  })

  it('a read answered with a card of the app is left out of the list of tools as well', async () => {
    const { as, hub, ticketOf } = world()
    const listed = (await as({ user: ann }).listTools()).tools.map(({ tool }) => tool)
    expect(listed).toContain('home_devices')
    expect(listed).not.toContain('home_picture')
    expect(await hub.callFor(call(ticketOf(ann).ticket, 'home_picture'))).toEqual({
      status: 'ok',
      result: 'a picture card',
    })
  })

  it('the picture of a camera is one of those, by its own declaration', () => {
    const appOnly = Object.values(METHOD_MCP_TOOLS).filter((decl) => decl.appOnly === true)
    expect(appOnly.map(({ tool }) => tool)).toEqual(['home_camera'])
  })
})

describe('the list is built once', () => {
  const names = async ({ hub, ticketOf }: ReturnType<typeof world>, user: AuthenticatedAgent) => {
    const list = await hub.functionsFor({ ticket: ticketOf(user).ticket })
    return list.status === 'ok' ? list.tools.map(({ tool }) => tool) : list.status
  }

  it('however many ask and call, and each still sees only their own', async () => {
    const home = world()
    expect(await names(home, ann)).toContain('home_calendar')
    const walks = home.listed()
    expect(walks).toBeGreaterThan(0)
    expect(await names(home, bob)).toEqual([
      'home_devices',
      'home_energy',
      'home_picture',
      'home_switch',
    ])
    await home.hub.callFor(call(home.ticketOf(ann).ticket, 'home_devices'))
    expect(home.listed()).toBe(walks)
  })

  it('and again when the hub serves other methods', async () => {
    const home = world()
    await names(home, ann)
    home.serve(['homeRead.energy'])
    expect(await names(home, ann)).toEqual(['home_energy'])
  })
})

describe('a call for a person', () => {
  it.each([null, '', '  '])('an argument left empty is one not given: %j', async (room) => {
    const { hub, ticketOf } = world()
    const answer = await hub.callFor(call(ticketOf(ann).ticket, 'home_devices', { room }))
    expect(answer).toEqual({ status: 'ok', result: { asked: 'u-ann', room: null } })
  })

  it('one that must be given is not taken away when empty', async () => {
    const { hub, ticketOf } = world()
    const ticket = ticketOf(ann).ticket
    expect(await hub.callFor(call(ticket, 'home_calendar', { day: '' }))).toMatchObject({
      status: 'ok',
    })
    expect(await hub.callFor(call(ticket, 'home_calendar', { day: null }))).toEqual({
      status: 'bad-arguments',
      fields: ['day'],
    })
  })

  it('runs as that person', async () => {
    const { hub, ticketOf } = world()
    const answer = await hub.callFor(call(ticketOf(ann).ticket, 'home_devices', { room: 'bagno' }))
    expect(answer).toEqual({ status: 'ok', result: { asked: 'u-ann', room: 'bagno' } })
  })

  it('knows no function the person may not use, no command and no other set', async () => {
    const { hub, ticketOf, wrote } = world()
    const ticket = ticketOf(bob).ticket
    for (const tool of ['home_calendar', 'home_change', 'ops_read', 'homeRead.devices']) {
      expect(await hub.callFor(call(ticket, tool))).toEqual({ status: 'unknown-tool' })
    }
    expect(wrote()).toBe(0)
  })

  it('names the argument that does not fit, never its value', async () => {
    const { hub, ticketOf } = world()
    const answer = await hub.callFor(
      call(ticketOf(ann).ticket, 'home_devices', { room: 'a secret place' }),
    )
    expect(answer).toEqual({ status: 'bad-arguments', fields: ['room'] })
  })

  it('answers a failure without its words', async () => {
    const { hub, ticketOf } = world()
    expect(await hub.callFor(call(ticketOf(ann).ticket, 'home_energy'))).toEqual({
      status: 'failed',
    })
  })
})

describe('the ticket', () => {
  it('reads nobody once its request is over, or when it was never made', async () => {
    const { hub, ticketOf } = world()
    const { ticket, end } = ticketOf(ann)
    end()
    for (const dead of [ticket, 'made-up']) {
      expect(await hub.functionsFor({ ticket: dead })).toEqual({ status: 'gone' })
      expect(await hub.callFor(call(dead, 'home_devices'))).toEqual({ status: 'gone' })
    }
  })

  it('is asked by the hub only: not by a person, an administrator or another node', async () => {
    const { as, ticketOf } = world()
    const { ticket } = ticketOf(ann)
    const admin: AuthenticatedAgent = { ...ann, id: 'u-admin', isAdmin: true, scopes: ['*'] }
    for (const ctx of [{ user: ann }, { user: admin }, createMeshTrpcContext('node:agent-1')]) {
      await expect(as(ctx).functionsFor({ ticket })).rejects.toThrow()
      await expect(as(ctx).callFor(call(ticket, 'home_devices'))).rejects.toThrow()
    }
  })
})
