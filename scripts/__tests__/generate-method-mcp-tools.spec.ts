import { describe, expect, it } from 'vitest'
import { mcpToolProblems, type McpToolRow } from '../lib/mcp-tool-problems.ts'

const row = (
  path: string,
  tool: string,
  effect: 'read' | 'write',
  kind: string,
  extra: Partial<McpToolRow> & { decl?: Partial<McpToolRow['decl']> } = {},
): McpToolRow => ({
  path,
  kind,
  inputKeys: ['id'],
  previewKind: null,
  ...extra,
  decl: { tool, effect, toolset: 'ops', ...extra.decl },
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

  it('refuses a secret-bearing method', () => {
    expect(mcpToolProblems([row('keychain.get', 'k', 'read', 'query')])[0]).toContain(
      'secret-bearing',
    )
    expect(mcpToolProblems([row('users.getPassword', 'u', 'read', 'query')])[0]).toContain(
      'secret-bearing',
    )
  })

  it('accepts a preview that is a query of the same cap', () => {
    expect(
      mcpToolProblems([
        row('a.set', 'a_set', 'write', 'mutation', {
          decl: { preview: { method: 'get' } },
          previewKind: 'query',
        }),
      ]),
    ).toEqual([])
  })

  it('refuses a preview that is missing, a mutation, or on a read tool', () => {
    const problems = mcpToolProblems([
      row('a.set', 'a_set', 'write', 'mutation', { decl: { preview: { method: 'nope' } } }),
      row('a.put', 'a_put', 'write', 'mutation', {
        decl: { preview: { method: 'del' } },
        previewKind: 'mutation',
      }),
      row('a.get', 'a_get', 'read', 'query', {
        decl: { preview: { method: 'get' } },
        previewKind: 'query',
      }),
    ])
    const text = problems.join('\n')
    expect(text).toContain('is not a method of the same cap')
    expect(text).toContain('must be a query')
    expect(text).toContain('only a write tool has a preview')
  })

  it('refuses an omit that names no input field', () => {
    expect(
      mcpToolProblems([
        row('a.set', 'a_set', 'write', 'mutation', { decl: { omit: ['ghost'] } }),
      ])[0],
    ).toContain('omit "ghost" is not an input field')
    expect(
      mcpToolProblems([row('a.set', 'a_set', 'write', 'mutation', { decl: { omit: ['id'] } })]),
    ).toEqual([])
  })
})
