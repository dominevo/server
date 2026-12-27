/**
 * `mcp.listTools` (planning#1392): the hub serves the MCP tool catalog — the cap
 * methods that declare `mcp:` — filtered to what the CALLER may call.
 *
 * Disarm checks (each was run):
 *   - skip the `callableBy` filter → the viewer is listed the admin-only tool and
 *     the token without the grant is listed every tool;
 *   - read the input schema with `io: 'output'` → the defaulted field turns required;
 *   - drop the effect/kind agreement check → a `write` tool on a query is listed;
 *   - keep `omit` fields in the schema → the omitted field is offered to the assistant;
 *   - skip the preview-served check → a write tool whose dry run cannot read is listed.
 */
import { z } from 'zod'
import { describe, expect, it } from 'vitest'
import type { GrantItem, McpToolDecl } from '@dominevo/types'
import type { AuthenticatedAgent } from '../../trpc/trpc.context.js'
import { adminProcedure, protectedProcedure, trpcRouter } from '../../trpc/trpc.middleware.js'
import { TRPCError } from '@trpc/server'
import { afterEach, beforeEach } from 'vitest'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { createMcpToolsRouter } from '../mcp-tools.router.js'

const admin: AuthenticatedAgent = {
  id: 'u-admin',
  username: 'admin',
  isAdmin: true,
  permissions: { isAdmin: true, allowedProviders: '*', allowedDevices: {} },
  isApiKey: false,
  interactive: true,
  userDelegated: true,
  scopes: ['*'],
}

/** A non-admin API token holding view grants on two capabilities. */
const viewer: AuthenticatedAgent = {
  ...admin,
  id: 'u-viewer',
  username: 'token:reader',
  isApiKey: true,
  interactive: false,
  isAdmin: false,
  permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
  scopes: [
    { type: 'capability', target: 'actions', access: ['view'] },
    { type: 'capability', target: 'addon-pages', access: ['view'] },
  ],
}

/** A token granted one device (view), not the capability: it reaches `switch.*` per device. */
const plugToken: AuthenticatedAgent = {
  ...viewer,
  id: 'u-plug',
  username: 'token:plug',
  scopes: [{ type: 'device', selector: { kind: 'ids', ids: [7] }, access: ['view'] }],
}

/** An API token holding no grant at all. */
const emptyToken: AuthenticatedAgent = {
  ...viewer,
  id: 'token:t',
  username: 'token:t',
  isApiKey: true,
  interactive: false,
  scopes: [],
}

const TOOLS: Readonly<Record<string, McpToolDecl>> = {
  'actions.get': { tool: 'widget_list', effect: 'read', toolset: 'ops' },
  'addons.uninstallPackage': {
    tool: 'widget_wipe',
    effect: 'write',
    toolset: 'configure',
    preview: { method: 'getOne' },
    omit: ['force'],
  },
  // A write tool whose preview the hub does not serve: its dry run could never read, never listed.
  'addons.rename': {
    tool: 'widget_rename',
    effect: 'write',
    toolset: 'configure',
    preview: { method: 'vanished' },
  },
  // A device-scoped cap method: listed for a per-device grant (the device is named by the input).
  'switch.getStatus': { tool: 'widget_switch', effect: 'read', toolset: 'ops' },
  'addonPages.listPages': { tool: 'widget_ping', effect: 'read', toolset: 'ops' },
  // The cap declares a write tool on a query: never listed.
  'actions.listForCamera': { tool: 'widget_mismatch', effect: 'write', toolset: 'configure' },
  // A device-role method whose cameras must be named unless the caller is unrestricted.
  'pipelineAnalytics.searchEvents': { tool: 'widget_search', effect: 'read', toolset: 'ops' },
  // Declared, but the hub does not serve it.
  'actions.nothing': { tool: 'widget_gone', effect: 'read', toolset: 'ops' },
}

function buildApp() {
  const holder: { procedures: Readonly<Record<string, unknown>> } = { procedures: {} }
  const app = trpcRouter({
    actions: trpcRouter({
      get: protectedProcedure
        .input(z.object({ limit: z.number().int().default(10), label: z.string().optional() }))
        .query(() => []),
      listForCamera: protectedProcedure.query(() => 1),
    }),
    addonPages: trpcRouter({ listPages: protectedProcedure.query(() => 'pong') }),
    addons: trpcRouter({
      uninstallPackage: adminProcedure
        .input(z.object({ id: z.string(), force: z.boolean().optional() }))
        .mutation(() => true),
      getOne: adminProcedure.input(z.object({ id: z.string() })).query(() => ({ id: 'x' })),
      rename: adminProcedure.input(z.object({ id: z.string() })).mutation(() => true),
    }),
    pipelineAnalytics: trpcRouter({
      searchEvents: protectedProcedure
        .input(
          z.object({ deviceId: z.number().optional(), deviceIds: z.array(z.number()).optional() }),
        )
        .query(() => 'ok'),
    }),
    switch: trpcRouter({
      getStatus: protectedProcedure.input(z.object({ deviceId: z.number() })).query(() => 1),
    }),
    mcp: createMcpToolsRouter(() => holder.procedures, {}, TOOLS),
  })
  holder.procedures = app._def.procedures
  return app
}

describe('mcp.listTools', () => {
  it('lists the declared tools with name, path, effect, toolset and the input JSON schema', async () => {
    const { tools } = await buildApp().createCaller({ user: admin }).mcp.listTools()
    const byTool = new Map(tools.map((t) => [t.tool, t]))
    expect([...byTool.keys()].toSorted()).toEqual([
      'widget_list',
      'widget_ping',
      'widget_search',
      'widget_switch',
      'widget_wipe',
    ])
    expect(byTool.get('widget_list')).toMatchObject({
      path: 'actions.get',
      effect: 'read',
      toolset: 'ops',
      inputSchema: { type: 'object', properties: { limit: { type: 'integer', default: 10 } } },
    })
    expect(byTool.get('widget_wipe')).toMatchObject({ effect: 'write', toolset: 'configure' })
    expect(byTool.get('widget_ping')?.inputSchema).toBeNull()
  })

  it('a defaulted input field is optional in the schema (what the caller sends)', async () => {
    const { tools } = await buildApp().createCaller({ user: admin }).mcp.listTools()
    const schema = tools.find((t) => t.tool === 'widget_list')?.inputSchema
    expect(schema?.['required'] ?? []).toEqual([])
  })

  it('never lists a tool the caller cannot call (the admin-only tool is absent for a viewer)', async () => {
    const { tools } = await buildApp().createCaller({ user: viewer }).mcp.listTools()
    expect(tools.map((t) => t.tool).toSorted()).toEqual(['widget_list', 'widget_ping'])
  })

  it('lists nothing for a token whose grants reach no method', async () => {
    const { tools } = await buildApp().createCaller({ user: emptyToken }).mcp.listTools()
    expect(tools).toEqual([])
  })

  it('omits a write tool that is a query, and a tool the hub does not serve', async () => {
    const { tools } = await buildApp().createCaller({ user: admin }).mcp.listTools()
    const names = tools.map((t) => t.tool)
    expect(names).not.toContain('widget_mismatch')
    expect(names).not.toContain('widget_gone')
  })

  it('is sorted by tool name', async () => {
    const { tools } = await buildApp().createCaller({ user: admin }).mcp.listTools()
    const names = tools.map((t) => t.tool)
    expect(names).toEqual(names.toSorted((a, b) => a.localeCompare(b)))
  })

  it('lists a device-scoped method for a per-device grant, and not for a caller with no grant', async () => {
    const plug = await buildApp().createCaller({ user: plugToken }).mcp.listTools()
    expect(plug.tools.map((t) => t.tool)).toEqual(['widget_search', 'widget_switch'])
    const none = await buildApp().createCaller({ user: emptyToken }).mcp.listTools()
    expect(none.tools.map((t) => t.tool)).not.toContain('widget_switch')
  })

  it('serves the preview path and drops an omitted field from the schema', async () => {
    const { tools } = await buildApp().createCaller({ user: admin }).mcp.listTools()
    const wipe = tools.find((t) => t.tool === 'widget_wipe')
    expect(wipe?.preview).toBe('addons.getOne')
    expect(wipe?.omit).toEqual(['force'])
    const { properties } = z
      .object({ properties: z.record(z.string(), z.unknown()) })
      .parse(wipe?.inputSchema)
    expect(Object.keys(properties)).toEqual(['id'])
    expect(tools.find((t) => t.tool === 'widget_list')).toMatchObject({ preview: null, omit: [] })
  })

  it('never lists a write tool whose preview the hub does not serve', async () => {
    const { tools } = await buildApp().createCaller({ user: admin }).mcp.listTools()
    expect(tools.map((t) => t.tool)).not.toContain('widget_rename')
  })
})

describe('mcp.listTools: a method whose cameras must be named', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  const person = (...items: GrantItem[]): AuthenticatedAgent => ({
    ...admin,
    id: 'u-person',
    username: 'person',
    isAdmin: false,
    isApiKey: false,
    permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
    scopes: [{ type: 'grants', items }],
  })
  const restricted = person({ kind: 'device', deviceId: 7 })
  const unrestricted = person({ kind: 'all-devices' })
  const toolsOf = async (user: AuthenticatedAgent): Promise<string[]> =>
    (await buildApp().createCaller({ user }).mcp.listTools()).tools.map((t) => t.tool)

  it('lists it for a person restricted to some cameras, an unrestricted person and an admin', async () => {
    expect(await toolsOf(restricted)).toContain('widget_search')
    expect(await toolsOf(unrestricted)).toContain('widget_search')
    expect(await toolsOf(admin)).toContain('widget_search')
  })

  it('does not list it for a person with no cameras', async () => {
    expect(await toolsOf(person())).not.toContain('widget_search')
  })

  it('still refuses the call itself: none named, or one camera outside the grants', async () => {
    const call = buildApp().createCaller({ user: restricted }).pipelineAnalytics.searchEvents
    await expect(call({})).rejects.toBeInstanceOf(TRPCError)
    await expect(call({ deviceIds: [7, 8] })).rejects.toBeInstanceOf(TRPCError)
    await expect(call({ deviceIds: [7] })).resolves.toBe('ok')
  })
})

describe('the personal-group methods are not MCP tools (planning#1259)', () => {
  // The catalog is opt-in (`mcp:` beside a method). A tool call is the same tRPC
  // procedure a session calls, so a regular user's call carries their own caller
  // (scoped-integration-instances.router.spec.ts); and nothing here offers these
  // methods to an assistant by declaration, so a new `mcp:` on one is a decision.
  it('declares no tool on notificationGroups.* or integrationInstances.*', async () => {
    const { METHOD_MCP_TOOLS } = await import('@dominevo/types')
    const paths = Object.keys(METHOD_MCP_TOOLS).filter(
      (path) => path.startsWith('notificationGroups.') || path.startsWith('integrationInstances.'),
    )
    expect(paths).toEqual([])
  })
})
