import { describe, expect, it } from 'vitest'
import { mcpToolProblems, type McpToolRow } from '../lib/mcp-tool-problems.ts'

const row = (path: string, tool: string, effect: 'read' | 'write', kind: string): McpToolRow => ({
  path,
  decl: { tool, effect, toolset: 'ops' },
  kind,
})

describe('mcpToolProblems', () => {
  it('accepts a sound set', () => {
    expect(
      mcpToolProblems([
        row('a.get', 'a_get', 'read', 'query'),
        row('a.set', 'a_set', 'write', 'mutation'),
      ]),
    ).toEqual([])
  })

  it('refuses a tool name declared twice', () => {
    const problems = mcpToolProblems([
      row('a.get', 'same', 'read', 'query'),
      row('b.get', 'same', 'read', 'query'),
    ])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('already declared by a.get')
  })

  it('refuses a name that is not snake_case', () => {
    expect(mcpToolProblems([row('a.get', 'Bad-Name', 'read', 'query')])[0]).toContain('snake_case')
  })

  it('refuses a read tool on a mutation and a write tool on a query', () => {
    const problems = mcpToolProblems([
      row('a.set', 'a_set', 'read', 'mutation'),
      row('a.get', 'a_get', 'write', 'query'),
    ])
    expect(problems.join('\n')).toContain('a read tool must be a query')
    expect(problems.join('\n')).toContain('a write tool must be a mutation')
  })
})
