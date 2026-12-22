/**
 * One NEW assistant write tool (`configure_link_devices`, planning#1455) through the whole gate,
 * built from the generated catalog declaration, not a hand-written entry: the dry run sends only
 * the preview READ and mints a token; the same arguments with the token send exactly one POST; the
 * token is then consumed, so a second use is refused and sends nothing.
 *
 * Disarm check (run): let `confirm` leave the token in the table → the last spec fails.
 */
import { METHOD_MCP_TOOLS, type McpToolEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { HubClient, HubHttpMethod } from '../../hub/hub-client.js'
import { runCatalogTool } from '../catalog.js'
import { MutationGate } from '../mutation-gate.js'
import { auditLog } from './fakes.js'

interface Call {
  readonly method: HubHttpMethod
  readonly path: string
  readonly input: unknown
}

const PATH = 'deviceManager.linkDevices'
const declared = METHOD_MCP_TOOLS[PATH]
if (declared === undefined || declared.preview === undefined) {
  throw new Error(`${PATH} is not a catalog tool with a preview`)
}

const LINK_TOOL: McpToolEntry = {
  tool: declared.tool,
  path: PATH,
  description: 'Link devices to one camera.',
  effect: 'write',
  toolset: 'configure',
  inputSchema: null,
  preview: `deviceManager.${declared.preview.method}`,
  omit: [],
}

function hub(): { client: HubClient; calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    client: {
      async call(method, path, input) {
        calls.push({ method, path, input })
        return { summary: 'On "cam": link "lamp".' }
      },
    },
  }
}

const ARGS = { cameraId: 1, add: [2], remove: [] }

describe('configure_link_devices through the gate', () => {
  const gate = () =>
    new MutationGate({
      allowMutations: true,
      audit: auditLog().sink,
      newToken: () => 'cfm_link',
    })

  it('previews, confirms once, consumes the token, and refuses a second use', async () => {
    const g = gate()
    const fake = hub()

    const dry = await runCatalogTool(g, fake.client, LINK_TOOL, ARGS, undefined)
    expect(dry).toMatchObject({ status: 'dry-run', confirm_token: 'cfm_link' })
    expect(fake.calls).toEqual([
      { method: 'GET', path: 'deviceManager.previewLinkDevices', input: ARGS },
    ])

    fake.calls.length = 0
    const done = await runCatalogTool(g, fake.client, LINK_TOOL, ARGS, 'cfm_link')
    expect(done).toMatchObject({ status: 'executed' })
    expect(fake.calls).toEqual([{ method: 'POST', path: PATH, input: ARGS }])

    fake.calls.length = 0
    const again = await runCatalogTool(g, fake.client, LINK_TOOL, ARGS, 'cfm_link')
    expect(again).toMatchObject({ status: 'refused' })
    expect(fake.calls).toEqual([])
  })
})
