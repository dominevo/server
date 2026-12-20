/**
 * The CLI's hub tools come from the hub's catalog (planning#1392): no hand-written
 * tool for a method that declares `mcp:`. A hub without the catalog leaves only the
 * local tools — and the answer says why.
 *
 * Disarm checks (each was run):
 *   - register every catalog tool regardless of its toolset → the toolset spec fails;
 *   - drop the `no-catalog` branch (fall back to a silent empty list) → the reason specs fail;
 *   - forward a write without the gate → the dry-run spec fails.
 */
import { describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import {
  HubRpcError,
  MutationGate,
  NO_CATALOG_REASON,
  type ConnectOutcome,
  type HubClient,
  type HubHttpMethod,
} from '@dominevo/develop'
import type { McpToolEntry } from '@dominevo/types'
import type { McpContext } from '../mcp/context.js'
import { createPublicServerWithCatalog } from '../mcp/server.js'
import { hubToolsLine } from '../mcp/catalog-tools.js'
import type { Toolset } from '../mcp/toolsets.js'

interface Call {
  readonly method: HubHttpMethod
  readonly path: string
  readonly input: unknown
}

const RENAME: McpToolEntry = {
  tool: 'configure_rename_device',
  path: 'deviceManager.setName',
  description: 'Rename a device.',
  effect: 'write',
  toolset: 'configure',
  inputSchema: {
    type: 'object',
    properties: { deviceId: { type: 'number' }, name: { type: 'string' } },
    required: ['deviceId', 'name'],
  },
  preview: 'deviceManager.getDevice',
  omit: ['stampUserNamed'],
}
const RECENT: McpToolEntry = {
  tool: 'recent_tracks',
  path: 'pipelineAnalytics.listRecentTracks',
  description: 'Recent tracks.',
  effect: 'read',
  toolset: 'ops',
  inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } },
  preview: null,
  omit: [],
}
/** Declares a name a local tool already owns. */
const CLASH: McpToolEntry = { ...RECENT, tool: 'ops_whoami', path: 'x.y' }

function hub(tools: readonly McpToolEntry[] | 'missing' | number): {
  client: HubClient
  calls: Call[]
} {
  const calls: Call[] = []
  return {
    calls,
    client: {
      async call(method, path, input) {
        calls.push({ method, path, input })
        if (path === 'mcp.listTools') {
          if (tools === 'missing') {
            throw new HubRpcError('No procedure found', 'NOT_FOUND', path, 404)
          }
          if (typeof tools === 'number') throw new HubRpcError('refused', 'ERR', path, tools)
          return { tools }
        }
        if (path === 'pipelineAnalytics.listRecentTracks') return { tracks: [{ id: 't1' }] }
        if (path === 'deviceManager.getDevice') return { id: 7, name: 'Old door' }
        return null
      },
    },
  }
}

function connected(client: HubClient): ConnectOutcome {
  return {
    ok: true,
    connection: {
      server: 'https://hub.example.test',
      token: 'tok',
      tier: 'admin',
      source: 'session',
      tls: {},
      client,
      adminHint: null,
      loginCommand: 'dominevo login',
    },
  }
}

const NO_SESSION: ConnectOutcome = {
  ok: false,
  reason: 'no-session',
  message: 'no usable hub session',
  action: 'run `dominevo login <host>` in a terminal',
}

async function open(toolsets: readonly Toolset[], outcome: () => ConnectOutcome) {
  const context: McpContext = {
    cliVersion: '9.9.9',
    hub: async () => outcome(),
    gate: new MutationGate({ allowMutations: true, newToken: () => 'cfm_fixed', audit: () => {} }),
    fetch: async () => new Response('{}'),
  }
  const { server, catalog } = createPublicServerWithCatalog({
    toolsets,
    context,
    versionPreflight: false,
  })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  const mcp = new Client({ name: 'test', version: '0.0.0' })
  await mcp.connect(b)
  return { mcp, catalog }
}

async function names(mcp: Client): Promise<string[]> {
  return (await mcp.listTools()).tools.map((t) => t.name).toSorted()
}

function firstText(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = Array.isArray(result.content) ? result.content : []
  const first = content[0]
  return first && first.type === 'text' ? first.text : ''
}

describe('hub tools from the catalog', () => {
  it('registers the hub tools with their description and input schema', async () => {
    const fake = hub([RENAME, RECENT])
    const { mcp, catalog } = await open(['ops', 'configure'], () => connected(fake.client))
    expect(await names(mcp)).not.toContain('recent_tracks')
    const status = await catalog.refresh()
    expect(status).toMatchObject({
      status: 'loaded',
      tools: ['configure_rename_device', 'recent_tracks'],
    })
    const listed = (await mcp.listTools()).tools
    const rename = listed.find((t) => t.name === 'configure_rename_device')
    expect(rename?.description).toContain('Rename a device.')
    expect(rename?.inputSchema.properties).toHaveProperty('deviceId')
    expect(rename?.inputSchema.properties).toHaveProperty('confirm_token')
  })

  it('serves only the tools of the selected toolsets', async () => {
    const fake = hub([RENAME, RECENT])
    const { mcp, catalog } = await open(['ops'], () => connected(fake.client))
    await catalog.refresh()
    const all = await names(mcp)
    expect(all).toContain('recent_tracks')
    expect(all).not.toContain('configure_rename_device')
  })

  it('a read tool forwards its arguments to the method and returns the answer', async () => {
    const fake = hub([RECENT])
    const { mcp, catalog } = await open(['ops'], () => connected(fake.client))
    await catalog.refresh()
    const body = firstText(await mcp.callTool({ name: 'recent_tracks', arguments: { limit: 5 } }))
    expect(body).toContain('"t1"')
    expect(fake.calls.at(-1)).toEqual({
      method: 'GET',
      path: 'pipelineAnalytics.listRecentTracks',
      input: { limit: 5 },
    })
  })

  it('a write tool is a dry run first, then the same arguments with the token write once', async () => {
    const fake = hub([RENAME])
    const { mcp, catalog } = await open(['configure'], () => connected(fake.client))
    await catalog.refresh()
    const args = { deviceId: 7, name: 'Porch' }
    const preview = firstText(
      await mcp.callTool({ name: 'configure_rename_device', arguments: args }),
    )
    expect(preview).toContain('"status": "dry-run"')
    expect(preview).toContain('cfm_fixed')
    expect(fake.calls.filter((c) => c.method === 'POST')).toEqual([])
    const done = firstText(
      await mcp.callTool({
        name: 'configure_rename_device',
        arguments: { ...args, confirm_token: 'cfm_fixed' },
      }),
    )
    expect(done).toContain('"status": "executed"')
    expect(fake.calls.filter((c) => c.method === 'POST')).toEqual([
      { method: 'POST', path: 'deviceManager.setName', input: args },
    ])
  })

  it('a catalog name a local tool already owns is skipped, and said so', async () => {
    const fake = hub([CLASH, RECENT])
    const { mcp, catalog } = await open(['ops'], () => connected(fake.client))
    const status = await catalog.refresh()
    expect(status).toMatchObject({ status: 'loaded', tools: ['recent_tracks'] })
    expect(status.status === 'loaded' && status.skipped).toEqual([
      { tool: 'ops_whoami', reason: 'a local tool has this name' },
    ])
    expect((await mcp.listTools()).tools.filter((t) => t.name === 'ops_whoami')).toHaveLength(1)
  })

  it('a refresh after login brings the tools in, and a hub that stops offering one drops it', async () => {
    const fake = hub([RECENT])
    let outcome: ConnectOutcome = NO_SESSION
    const { mcp, catalog } = await open(['ops'], () => outcome)
    await catalog.refresh()
    expect(await names(mcp)).not.toContain('recent_tracks')
    outcome = connected(fake.client)
    await catalog.refresh()
    expect(await names(mcp)).toContain('recent_tracks')
    const empty = hub([])
    outcome = connected(empty.client)
    await catalog.refresh()
    expect(await names(mcp)).not.toContain('recent_tracks')
  })
})

describe('local tools only, with the reason', () => {
  it('a hub without the catalog: local tools only and one clear sentence', async () => {
    const fake = hub('missing')
    const { mcp, catalog } = await open(['ops', 'configure'], () => connected(fake.client))
    const status = await catalog.refresh()
    expect(status).toEqual({
      status: 'local-only',
      reason: 'no-catalog',
      message: NO_CATALOG_REASON,
    })
    expect(await names(mcp)).not.toContain('recent_tracks')
    expect(await names(mcp)).toContain('ops_whoami')
    const asked = await mcp.callTool({ name: 'hub_tools', arguments: {} })
    expect(firstText(asked)).toContain(NO_CATALOG_REASON)
  })

  it.each([
    [403, 'unauthorized', 'dominevo login'],
    [500, 'unreachable', 'could not be read'],
  ] as const)('a hub answering %i: reason %s, its own sentence, not "no catalog"', async (code, reason, hint) => {
    const fake = hub(code)
    const { mcp, catalog } = await open(['ops'], () => connected(fake.client))
    const status = await catalog.refresh()
    expect(status).toMatchObject({ status: 'local-only', reason })
    const line = hubToolsLine(status)
    expect(line).toContain(`local tools only (${reason})`)
    expect(line).toContain(hint)
    expect(line).not.toContain(NO_CATALOG_REASON)
    expect(firstText(await mcp.callTool({ name: 'hub_tools', arguments: {} }))).toContain(hint)
  })

  it('the start line says how many hub tools loaded, or why none', async () => {
    const ok = await open(['ops'], () => connected(hub([RECENT]).client))
    expect(hubToolsLine(await ok.catalog.refresh())).toBe(
      "dominevo mcp: 1 hub tool(s) from the hub's catalog",
    )
    const none = await open(['ops'], () => connected(hub('missing').client))
    expect(hubToolsLine(await none.catalog.refresh())).toContain(
      `local tools only (no-catalog) — ${NO_CATALOG_REASON}`,
    )
  })

  it('no session: local tools only, and the login action is the reason', async () => {
    const { mcp, catalog } = await open(['ops'], () => NO_SESSION)
    const status = await catalog.refresh()
    expect(status).toMatchObject({ status: 'local-only', reason: 'no-session' })
    const asked = firstText(await mcp.callTool({ name: 'hub_tools', arguments: {} }))
    expect(asked).toContain('dominevo login')
  })

  it('hub_tools lists what the hub offers when the catalog is there', async () => {
    const fake = hub([RECENT])
    const { mcp } = await open(['ops'], () => connected(fake.client))
    const asked = firstText(await mcp.callTool({ name: 'hub_tools', arguments: {} }))
    expect(asked).toContain('"status": "loaded"')
    expect(asked).toContain('recent_tracks')
  })
})
