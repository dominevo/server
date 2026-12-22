import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { METHOD_MCP_TOOLS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createPublicServer } from '../mcp/server.js'
import type { Toolset } from '../mcp/toolsets.js'
import { noSessionContext } from './ops-fake-hub.js'

const DEFAULT: readonly Toolset[] = ['setup', 'ops', 'configure', 'support']

interface Listed {
  readonly name: string
  readonly description: string
  readonly inputSchema: unknown
}

async function connect(): Promise<Client> {
  const server = createPublicServer({
    toolsets: DEFAULT,
    context: noSessionContext(),
    versionPreflight: false,
  })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  const client = new Client({ name: 'test', version: '0.0.0' })
  await client.connect(b)
  return client
}

async function listTools(): Promise<readonly Listed[]> {
  const client = await connect()
  return (await client.listTools()).tools.map((t) => ({
    name: t.name,
    description: t.description ?? '',
    inputSchema: t.inputSchema,
  }))
}

/** JSON-Schema paths whose `items` is an array (the tuple form that strict hosts refuse). */
function tuplePaths(node: unknown, path: string, out: string[]): string[] {
  if (Array.isArray(node)) {
    node.forEach((child, i) => tuplePaths(child, `${path}/${i}`, out))
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, child] of Object.entries(node)) {
      if ((key === 'items' && Array.isArray(child)) || key === 'prefixItems') out.push(path)
      tuplePaths(child, `${path}/${key}`, out)
    }
  }
  return out
}

describe('dominevo mcp: what the tool list advertises', () => {
  it('no tool advertises a tuple-form `items` (a host that validates strictly drops the whole tool)', async () => {
    const offenders = (await listTools()).flatMap((t) =>
      tuplePaths(t.inputSchema, '', []).map((p) => `${t.name}${p}`),
    )
    expect(offenders).toEqual([])
  })

  it('every tool a description tells the caller to use is served by the same toolsets', async () => {
    const tools = await listTools()
    // A tool the hub serves by its own metadata (`mcp:` on a cap method) joins the list at run time.
    const served = new Set([
      ...tools.map((t) => t.name),
      ...Object.values(METHOD_MCP_TOOLS).map((t) => t.tool),
    ])
    const missing = tools.flatMap((t) =>
      [...t.description.matchAll(/\b((?:configure|ops|setup)_[a-z][a-z_]*[a-z])\b/g)]
        .map((m) => m[1] ?? '')
        .filter((name) => !served.has(name))
        .map((name) => `${t.name} -> ${name}`),
    )
    expect(missing).toEqual([])
  })

  it('the rule save tool still refuses a rule that does not match the schema, naming the field', async () => {
    const client = await connect()
    const result = await client.callTool({
      name: 'configure_notification_rule_save',
      arguments: { rule: { name: '' } },
    })
    const content = Array.isArray(result.content) ? result.content : []
    const first = content[0]
    const body = first && first.type === 'text' ? first.text : ''
    expect(body).toContain('does not match the notification rule schema')
    expect(body).toContain('name')
  })
})
