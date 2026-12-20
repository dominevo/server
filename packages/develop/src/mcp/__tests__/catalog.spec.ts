/**
 * The generic MCP client over the hub's tool catalog (planning#1392).
 *
 * Disarm checks (each was run):
 *   - treat a 404 like any failure → the "hub has no catalog" reason is lost;
 *   - skip the schema check on the answer → a malformed catalog is trusted;
 *   - forward a `write` tool without the gate → the dry-run spec fails;
 *   - skip `isSecretBearing` → the secret-bearing refusal spec fails.
 */
import { describe, expect, it } from 'vitest'
import type { McpToolEntry } from '@dominevo/types'
import {
  HubHttpError,
  HubRpcError,
  type HubClient,
  type HubHttpMethod,
} from '../../hub/hub-client.js'
import { MutationGate } from '../mutation-gate.js'
import { loadMcpCatalog, NO_CATALOG_REASON, runCatalogTool } from '../catalog.js'
import { auditLog } from './fakes.js'

interface Call {
  readonly method: HubHttpMethod
  readonly path: string
  readonly input: unknown
}

function client(answer: (path: string) => unknown): { client: HubClient; calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    client: {
      async call(method, path, input) {
        calls.push({ method, path, input })
        return answer(path)
      },
    },
  }
}

const READ: McpToolEntry = {
  tool: 'recent_tracks',
  path: 'pipelineAnalytics.listRecentTracks',
  description: 'Recent tracks.',
  effect: 'read',
  toolset: 'ops',
  inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } },
}
const WRITE: McpToolEntry = {
  tool: 'configure_rename_device',
  path: 'deviceManager.setName',
  description: 'Rename.',
  effect: 'write',
  toolset: 'configure',
  inputSchema: null,
}

describe('loadMcpCatalog', () => {
  it('reads mcp.listTools with a GET and returns the tools', async () => {
    const fake = client(() => ({ tools: [READ, WRITE] }))
    const load = await loadMcpCatalog(fake.client)
    expect(fake.calls).toEqual([{ method: 'GET', path: 'mcp.listTools', input: undefined }])
    expect(load).toEqual({ ok: true, tools: [READ, WRITE] })
  })

  it('a hub without the method says so by name (404), not "unreachable"', async () => {
    const fake = client(() => {
      throw new HubRpcError(
        'No procedure found on path "mcp.listTools"',
        'NOT_FOUND',
        'mcp.listTools',
        404,
      )
    })
    const load = await loadMcpCatalog(fake.client)
    expect(load).toEqual({ ok: false, reason: 'no-catalog', message: NO_CATALOG_REASON })
    expect(NO_CATALOG_REASON).toContain('does not serve a tool catalog')
  })

  it('an HTTP 404 is the same answer', async () => {
    const fake = client(() => {
      throw new HubHttpError('mcp.listTools: HTTP 404', 404, 'mcp.listTools')
    })
    expect((await loadMcpCatalog(fake.client)).ok).toBe(false)
    const load = await loadMcpCatalog(fake.client)
    expect(load.ok === false && load.reason).toBe('no-catalog')
  })

  it('any other failure is `unreachable`, with the hub error in the message', async () => {
    const fake = client(() => {
      throw new Error('ECONNREFUSED')
    })
    const load = await loadMcpCatalog(fake.client)
    expect(load).toMatchObject({ ok: false, reason: 'unreachable' })
    expect(load.ok === false && load.message).toContain('ECONNREFUSED')
  })

  it('a malformed catalog is refused, not trusted', async () => {
    const fake = client(() => ({ tools: [{ tool: 'x' }] }))
    const load = await loadMcpCatalog(fake.client)
    expect(load).toMatchObject({ ok: false, reason: 'unreachable' })
    expect(load.ok === false && load.message).toContain('unexpected')
  })
})

describe('runCatalogTool', () => {
  const gate = (audit = auditLog()) =>
    new MutationGate({ allowMutations: true, audit: audit.sink, newToken: () => 'cfm_fixed' })

  it('a read tool forwards the arguments to its method as a GET and redacts a declared secret', async () => {
    const fake = client(() => ({ rows: [1], secret: { $secret: 'secret://x', v: 1 } }))
    const out = await runCatalogTool(gate(), fake.client, READ, { limit: 3 }, undefined)
    expect(fake.calls).toEqual([
      { method: 'GET', path: 'pipelineAnalytics.listRecentTracks', input: { limit: 3 } },
    ])
    expect(out).toEqual({ status: 'ok', result: { rows: [1], secret: '[SECRET]' } })
  })

  it('a write tool is a DRY RUN first: nothing is sent, a one-shot token comes back', async () => {
    const fake = client(() => null)
    const out = await runCatalogTool(
      gate(),
      fake.client,
      WRITE,
      { deviceId: 7, name: 'Door' },
      undefined,
    )
    expect(fake.calls).toEqual([])
    expect(out).toMatchObject({
      status: 'dry-run',
      confirm_token: 'cfm_fixed',
      dryRun: {
        tool: 'configure_rename_device',
        method: 'deviceManager.setName',
        input: { deviceId: 7, name: 'Door' },
      },
    })
  })

  it('the same arguments with the token execute exactly one POST', async () => {
    const fake = client(() => null)
    const g = gate()
    await runCatalogTool(g, fake.client, WRITE, { deviceId: 7, name: 'Door' }, undefined)
    const out = await runCatalogTool(
      g,
      fake.client,
      WRITE,
      { deviceId: 7, name: 'Door' },
      'cfm_fixed',
    )
    expect(fake.calls).toEqual([
      { method: 'POST', path: 'deviceManager.setName', input: { deviceId: 7, name: 'Door' } },
    ])
    expect(out).toMatchObject({ status: 'executed' })
  })

  it('different arguments with the token are refused and nothing is sent', async () => {
    const fake = client(() => null)
    const g = gate()
    await runCatalogTool(g, fake.client, WRITE, { deviceId: 7, name: 'Door' }, undefined)
    const out = await runCatalogTool(
      g,
      fake.client,
      WRITE,
      { deviceId: 7, name: 'Other' },
      'cfm_fixed',
    )
    expect(out).toMatchObject({ status: 'refused' })
    expect(fake.calls).toEqual([])
  })

  it('refuses a tool whose method returns secret material, before any call', async () => {
    const fake = client(() => null)
    const secretTool: McpToolEntry = { ...READ, path: 'userManagement.getUserPasswordHash' }
    const out = await runCatalogTool(gate(), fake.client, secretTool, {}, undefined)
    expect(out).toMatchObject({ status: 'refused' })
    expect(fake.calls).toEqual([])
  })

  it('a hub refusal is a typed failure with the hub reason, not a throw', async () => {
    const fake = client(() => {
      throw new HubRpcError(
        'Admin required',
        'FORBIDDEN',
        'pipelineAnalytics.listRecentTracks',
        403,
      )
    })
    const out = await runCatalogTool(gate(), fake.client, READ, {}, undefined)
    expect(out).toEqual({
      status: 'failed',
      reason: 'pipelineAnalytics.listRecentTracks: Admin required',
    })
  })
})
