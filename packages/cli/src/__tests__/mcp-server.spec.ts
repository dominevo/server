import { describe, expect, it } from 'vitest'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import {
  MutationGate,
  type AuditRecord,
  type ConnectOutcome,
  type HubClient,
  type HubHttpMethod,
} from '@dominevo/develop'
import type { McpContext } from '../mcp/context.js'
import { createPublicServerWithCatalog } from '../mcp/server.js'
import type { Toolset } from '../mcp/toolsets.js'

interface Call {
  readonly method: HubHttpMethod
  readonly path: string
  readonly input: unknown
}

/** The hub's catalog entry of the rename tool: a cap method that declares `mcp:` (planning#1392). */
const RENAME_TOOL = {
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
} as const

/** A hub that serves the catalog to an admin and offers a protected credential nothing. */
function fakeHubClient(admin = true): {
  client: HubClient
  calls: Call[]
} {
  const calls: Call[] = []
  return {
    calls,
    client: {
      async call(method, path, input) {
        calls.push({ method, path, input })
        if (path === 'mcp.listTools') return { tools: admin ? [RENAME_TOOL] : [] }
        if (path === 'deviceManager.getDevice') return { id: 7, name: 'Old' }
        return null
      },
    },
  }
}

function connected(client: HubClient, tier: 'admin' | 'protected' = 'admin'): ConnectOutcome {
  return {
    ok: true,
    connection: {
      server: 'https://hub.example.test',
      token: 'tok-should-never-appear-in-output',
      tier,
      source: 'session',
      tls: {},
      client,
      adminHint: tier === 'admin' ? null : 'log in as admin',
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

function context(hub: ConnectOutcome, audit: AuditRecord[] = []): McpContext {
  return {
    cliVersion: '9.9.9',
    hub: async () => hub,
    gate: new MutationGate({
      allowMutations: true,
      audit: (r) => audit.push(r),
    }),
    fetch: async (url) =>
      new Response(JSON.stringify({ version: url.includes('server') ? '2.0.0' : '1.0.0' })),
  }
}

async function connect(
  toolsets: readonly Toolset[],
  ctx: McpContext,
  registerDevelop?: (server: McpServer) => void,
): Promise<Client> {
  const { server, catalog } = createPublicServerWithCatalog({
    toolsets,
    context: ctx,
    versionPreflight: false,
    ...(registerDevelop ? { registerDevelop } : {}),
  })
  await catalog.refresh()
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  const client = new Client({ name: 'test', version: '0.0.0' })
  await client.connect(b)
  return client
}

async function toolNames(client: Client): Promise<string[]> {
  return (await client.listTools()).tools.map((t) => t.name).toSorted()
}

function firstText(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = Array.isArray(result.content) ? result.content : []
  const first = content[0]
  return first && first.type === 'text' ? first.text : ''
}

const OPS_TOOLS = [
  'api_call',
  'api_describe',
  'api_search',
  'capability_describe',
  'client_logs',
  'debug_report',
  'hub_tools',
  'ops_logs_export',
  'ops_update_apply',
  'ops_whoami',
  'setup_benchmark',
  'setup_locations',
  'setup_pipeline',
  'setup_recording',
  'setup_streams',
  'version_check',
]

describe('dominevo mcp — toolset selection', () => {
  const ctx = context(connected(fakeHubClient().client))

  it('serves setup, ops, configure and support by default, and no develop tools', async () => {
    const client = await connect(['setup', 'ops', 'configure', 'support'], ctx, () => {
      throw new Error('develop must not register')
    })
    expect(await toolNames(client)).toEqual(
      [
        'configure_addon_install',
        'configure_addon_uninstall',
        'configure_addon_update',
        'configure_addons_search',
        'configure_alarm',
        'configure_alarm_set',
        'configure_automation_questionnaire',
        'configure_automation_save',
        'configure_backup_schedule_set',
        'configure_backups',
        'configure_calibrate_apply',
        'configure_calibrate_camera',
        'configure_camera_add',
        'configure_camera_adopt',
        'configure_camera_discover',
        'configure_camera_functions',
        'configure_camera_probe',
        'configure_camera_providers',
        'configure_camera_scan',
        'configure_export_set',
        'configure_exports',
        'configure_ha_guide',
        'configure_notification_rule_questionnaire',
        'configure_notification_rule_save',
        'configure_notification_rules_list',
        'configure_notification_target_test',
        'configure_notification_target_upsert',
        'configure_notification_targets',
        'configure_notifiers',
        'configure_oidc',
        'configure_remote_access',
        'configure_remote_access_set',
        'configure_network',
        'configure_network_set',
        'configure_node_detection',
        'configure_rename_device',
        'configure_secret_apply',
        'configure_secret_request',
        'configure_setup_location_create',
        'configure_setup_locations',
        'configure_setup_pipeline',
        'configure_setup_recording',
        'configure_setup_streams',
        'configure_users',
        'configure_zone_upsert',
        'configure_zones',
        ...OPS_TOOLS.filter((n) => n !== 'version_check'),
        'docs_read',
        'docs_search',
        'setup_about',
        'setup_add_node',
        'setup_connect',
        'setup_core_addons',
        'setup_discover_hubs',
        'setup_feasibility',
        'setup_host_check',
        'setup_install_guide',
        'setup_login',
        'setup_login_wait',
        'media_storage_check',
        'migrations_status',
        'report_issue',
        'setup_wizard',
        'support_benchmark_run',
        'support_network_doctor',
        'live_protocol_check',
        'live_protocol_sessions',
        'live_protocol_test',
        'support_node_benchmark_start',
        'support_diagnose_remote_playback',
        'support_benchmark_status',
        'support_diagnose_accelerator',
        'support_diagnose_camera',
        'support_draft_issue',
        'support_draft_pr',
        'version_check',
      ].toSorted(),
    )
  })

  it('serves only the named toolset', async () => {
    expect(await toolNames(await connect(['setup'], ctx))).toContain('setup_about')
    expect(await toolNames(await connect(['ops'], ctx))).toEqual(OPS_TOOLS)
  })

  it('develop registers through the injected shared registration', async () => {
    const client = await connect(['develop'], ctx, (server) => {
      server.tool('list_addons', 'stand-in for the mcp-develop registration', {}, async () => ({
        content: [{ type: 'text', text: '[]' }],
      }))
    })
    expect(await toolNames(client)).toEqual(['list_addons'])
  })
})

describe('dominevo mcp — hub-less and session behaviour', () => {
  it('setup_about needs no hub: versions and host kinds', async () => {
    const client = await connect(['setup'], context(NO_SESSION))
    const body = firstText(await client.callTool({ name: 'setup_about', arguments: {} }))
    expect(body).toContain('9.9.9')
    expect(body).toContain('2.0.0')
    expect(body).toContain('unraid')
  })

  it('setup_host_check needs no hub: it inspects this machine and names an image or the native app', async () => {
    const client = await connect(['setup'], context(NO_SESSION))
    const res = await client.callTool({
      name: 'setup_host_check',
      arguments: {},
    })
    expect(res.isError).not.toBe(true)
    const body = firstText(res)
    expect(body).toContain('"passthrough"')
    expect(body).toMatch(/"imageTag": "(intel|amd)-latest"|"nativeApp": "/)
  })

  it('setup_host_check labels its answer as this computer, never as the hub', async () => {
    const client = await connect(['setup'], context(NO_SESSION))
    const body = firstText(await client.callTool({ name: 'setup_host_check', arguments: {} }))
    expect(body).toContain('"machine": "this computer (where the assistant runs)"')
    expect(body).toContain('not a hub')
  })

  it('without a session a hub tool answers "run dominevo login" as an isError result', async () => {
    const client = await connect(['ops', 'configure'], context(NO_SESSION))
    const who = await client.callTool({ name: 'ops_whoami', arguments: {} })
    expect(who.isError).toBe(true)
    expect(firstText(who)).toContain('"status": "no-session"')
    expect(firstText(who)).toContain('dominevo login')
    // The hub's own tools come from its catalog: no session, no hub tool, and the
    // `hub_tools` answer says why.
    expect(await toolNames(client)).not.toContain('configure_rename_device')
    const why = await client.callTool({ name: 'hub_tools', arguments: {} })
    expect(firstText(why)).toContain('local-only')
    expect(firstText(why)).toContain('dominevo login')
  })

  it('ops_whoami names the hub and never prints the credential', async () => {
    const { client } = fakeHubClient()
    const mcp = await connect(['ops'], context(connected(client)))
    const body = firstText(await mcp.callTool({ name: 'ops_whoami', arguments: {} }))
    expect(body).toContain('https://hub.example.test')
    expect(body).not.toContain('tok-should-never-appear')
  })
})

describe('dominevo mcp — configure writes are two-step through the gate', () => {
  async function rename(
    mcp: Client,
    args: { deviceId: number; name: string; confirm_token?: string },
  ): Promise<string> {
    return firstText(await mcp.callTool({ name: 'configure_rename_device', arguments: args }))
  }

  it('a call without a token previews and writes nothing', async () => {
    const { client, calls } = fakeHubClient()
    const mcp = await connect(['configure'], context(connected(client)))
    const body = await rename(mcp, { deviceId: 7, name: 'Porch' })
    expect(body).toContain('"status": "dry-run"')
    expect(body).toContain('"method": "deviceManager.setName"')
    expect(body).toContain('cfm_')
    expect(calls.filter((c) => c.method === 'POST')).toEqual([])
    expect(body).toContain('"current"')
  })

  it('the token applies exactly the previewed arguments, once', async () => {
    const { client, calls } = fakeHubClient()
    const mcp = await connect(['configure'], context(connected(client)))
    const preview = await rename(mcp, { deviceId: 7, name: 'Porch' })
    const token = /cfm_[0-9a-f]+/.exec(preview)?.[0] ?? ''
    expect(await rename(mcp, { deviceId: 7, name: 'Porch', confirm_token: token })).toContain(
      '"status": "executed"',
    )
    const writes = calls.filter((c) => c.method === 'POST')
    expect(writes).toEqual([
      {
        method: 'POST',
        path: 'deviceManager.setName',
        input: { deviceId: 7, name: 'Porch' },
      },
    ])
    // single use
    expect(await rename(mcp, { deviceId: 7, name: 'Porch', confirm_token: token })).toContain(
      '"status": "refused"',
    )
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1)
  })

  it('a token does not apply different arguments', async () => {
    const { client, calls } = fakeHubClient()
    const mcp = await connect(['configure'], context(connected(client)))
    const preview = await rename(mcp, { deviceId: 7, name: 'Porch' })
    const token = /cfm_[0-9a-f]+/.exec(preview)?.[0] ?? ''
    const body = await rename(mcp, {
      deviceId: 7,
      name: 'Garage',
      confirm_token: token,
    })
    expect(body).toContain('"status": "refused"')
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0)
  })

  it('a credential the hub offers no tool is not given the tool at all', async () => {
    const { client, calls } = fakeHubClient(false)
    const mcp = await connect(['configure'], context(connected(client, 'protected')))
    expect(await toolNames(mcp)).not.toContain('configure_rename_device')
    expect(calls.map((c) => c.path)).toEqual(['mcp.listTools'])
  })
})
