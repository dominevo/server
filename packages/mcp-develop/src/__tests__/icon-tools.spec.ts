import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolResultSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { readSkill } from '@dominevo/develop'
import { registerDevelopTools, type RegisterDevelopOptions } from '../register.js'

const TOOLS = ['icon_kit', 'check_icon', 'preview_icons', 'install_icon']

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

async function connect(annotationsFor?: RegisterDevelopOptions['annotationsFor']): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' })
  registerDevelopTools(server, {
    only: TOOLS,
    ...(annotationsFor !== undefined ? { annotationsFor } : {}),
  })
  const client = new Client({ name: 'test-client', version: '0.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  return client
}

async function call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  const client = await connect()
  return CallToolResultSchema.parse(await client.callTool({ name, arguments: args }))
}

function textOf(result: CallToolResult): unknown {
  const first = result.content[0]
  if (first?.type !== 'text') throw new Error('no text answer')
  return JSON.parse(first.text)
}

/** An icon made only of what `icon_kit` answered, the way a client does it. */
async function drawFromKit(): Promise<string> {
  const kit = z.object({ skeleton: z.string() }).parse(textOf(await call('icon_kit', {})))
  return kit.skeleton.replace(
    '{{BODY}}',
    '<rect x="14" y="10" width="36" height="38" rx="6" fill="url(#dg)"/>',
  )
}

describe('the icon tools over MCP', () => {
  it('registers the four, each named by the skill', async () => {
    const { tools } = await (await connect()).listTools()
    expect(tools.map((tool) => tool.name).toSorted()).toEqual(TOOLS.toSorted())
    const skill = readSkill('dominevo-icon')?.content ?? ''
    for (const name of TOOLS) expect(skill).toContain(`\`${name}\``)
  })

  it('marks the two that only read, and lets the host decide otherwise', async () => {
    const { tools } = await (await connect()).listTools()
    const readOnly = tools.filter((tool) => tool.annotations?.readOnlyHint === true)
    expect(readOnly.map((tool) => tool.name).toSorted()).toEqual(['check_icon', 'icon_kit'])
    const own = await (await connect(() => ({ title: 'Host' }))).listTools()
    expect(own.tools.map((tool) => tool.annotations)).toEqual(TOOLS.map(() => ({ title: 'Host' })))
  })

  it('takes a drawing from the kit to the addon', async () => {
    const svg = await drawFromKit()
    expect(textOf(await call('check_icon', { svg }))).toMatchObject({ ok: true, findings: [] })

    const preview = await call('preview_icons', { proposals: [{ label: 'Idea one', svg }] })
    const files = z.object({ htmlFile: z.string(), pngFile: z.string() }).parse(textOf(preview))
    made.push(path.dirname(files.pngFile))
    const image = preview.content[1]
    if (image?.type !== 'image') throw new Error('no image answer')
    expect(image.mimeType).toBe('image/png')
    expect(Buffer.from(image.data, 'base64')).toEqual(fs.readFileSync(files.pngFile))

    const addonDir = fs.mkdtempSync(path.join(os.tmpdir(), 'icon-tools-spec-'))
    made.push(addonDir)
    const manifest = path.join(addonDir, 'package.json')
    fs.writeFileSync(manifest, JSON.stringify({ dominevo: { addons: [{ id: 'a' }] } }))
    const installed = await call('install_icon', { addonDir, svg, target: 'addon' })
    expect(textOf(installed)).toMatchObject({ ok: true })
    expect(fs.readFileSync(manifest, 'utf8')).toContain('assets/icon.svg')
  })

  it('answers a refusal as findings, and a wrong call as an error', async () => {
    expect(textOf(await call('check_icon', { svg: '<svg onload="x"/>' }))).toMatchObject({
      ok: false,
    })
    const wrong = await call('install_icon', { addonDir: 'a', svg: '', target: 'addon' })
    expect(wrong.isError).toBe(true)
  })
})
