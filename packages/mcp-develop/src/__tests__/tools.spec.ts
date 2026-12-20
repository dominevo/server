import { describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { registerDevelopTools, type RegisterDevelopOptions } from '../register.js'
import { findWorkspaceRoot, listAddonPackages, listSkills, readSkill } from '@dominevo/develop'

describe('mcp-develop wiring (library surface)', () => {
  it('resolves the workspace and lists addons + skills', () => {
    const root = findWorkspaceRoot()
    expect(root).toBeTruthy()
    if (!root) return
    expect(listAddonPackages(root).length).toBeGreaterThan(5)
    const skills = listSkills()
    expect(skills.map((s) => s.id)).toEqual(
      expect.arrayContaining([
        'dominevo-addon',
        'dominevo-capability',
        'dominevo-secrets',
        'dominevo-docs',
        'dominevo-app',
        'architecture',
        'track-review',
      ]),
    )
    // The pre-rename ids still resolve, to the renamed files.
    expect(readSkill('track-review')?.content).toContain('track_review_apply')
    expect(readSkill('add-addon')?.info.id).toBe('dominevo-addon')
    expect(readSkill('sync-docs')?.content).toContain('name: dominevo-docs')
  })
})

describe('registerDevelopTools options', () => {
  async function toolNames(options?: RegisterDevelopOptions): Promise<string[]> {
    const server = new McpServer({ name: 'test', version: '0.0.0' })
    registerDevelopTools(server, options)
    const client = new Client({ name: 'test-client', version: '0.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(a), client.connect(b)])
    const { tools } = await client.listTools()
    return tools.map((t) => t.name).toSorted()
  }

  it('registers only the named tools, and no track review, when `only` is given', async () => {
    expect(await toolNames({ only: ['list_addons', 'validate_addon'] })).toEqual([
      'list_addons',
      'validate_addon',
    ])
  })

  it('registers everything, track review included, with no options', async () => {
    const all = await toolNames()
    expect(all).toContain('scaffold_cap_stub')
    expect(all).toContain('addon_gate')
    expect(all.some((n) => n.startsWith('track_review_'))).toBe(true)
    expect(all).toContain('track_funnel')
    expect(all).toContain('occupancy_audit')
  })

  it('registers the analysis tools alone when only they are asked for', async () => {
    expect(await toolNames({ only: ['track_funnel', 'occupancy_audit'], analysis: true })).toEqual([
      'occupancy_audit',
      'track_funnel',
    ])
  })

  it('filters the analysis tools by name like the others', async () => {
    expect(await toolNames({ only: ['track_funnel'], analysis: true })).toEqual(['track_funnel'])
  })
})
