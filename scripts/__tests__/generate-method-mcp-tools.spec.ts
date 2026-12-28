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

  it('refuses a tool for the app alone that the app is not offered', () => {
    const appOnly = (data?: 'home') =>
      mcpToolProblems([
        row('a.get', 'a_get', 'read', 'query', {
          decl: { appOnly: true, ...(data === undefined ? {} : { data }) },
        }),
      ])
    expect(appOnly('home')).toEqual([])
    expect(appOnly()).toEqual(['a.get: only a light tool (data) is for the app alone'])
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

  it('holds a light tool to a read or a proposal with at most three flat arguments', () => {
    const light = (
      extra: Partial<McpToolRow> = {},
      effect: McpToolRow['decl']['effect'] = 'read',
    ) =>
      mcpToolProblems([
        row('a.get', 'a_get', effect, effect === 'read' ? 'query' : 'mutation', {
          ...extra,
          decl: { data: 'home' },
        }),
      ])
    expect(light({ inputKeys: ['a', 'b', 'c'] })).toEqual([])
    expect(light({ inputKeys: ['a', 'b', 'c', 'd'] })[0]).toContain('at most 3 fields')
    expect(light({ inputKeys: null })[0]).toContain('at most 3 fields')
    expect(light({}, 'write')[0]).toContain('only reads or proposes')
    // A proposal changes nothing, and is a mutation: it is not read twice, nor kept by a cache.
    expect(light({}, 'propose')).toEqual([])
    expect(light({ kind: 'query' }, 'propose')[0]).toContain('must be a mutation')
    expect(mcpToolProblems([row('a.do', 'a_do', 'propose', 'mutation')])[0]).toContain('light tool')
    // The same shape is fine for a tool that is not offered to a light model.
    expect(
      mcpToolProblems([
        row('a.get', 'a_get', 'read', 'query', { inputKeys: ['a', 'b', 'c', 'd'] }),
      ]),
    ).toEqual([])
  })

  it('refuses a light set too long to choose from', () => {
    const set = (count: number) =>
      mcpToolProblems(
        Array.from({ length: count }, (_, i) =>
          row(`a.m${i}`, `a_${i}`, 'read', 'query', { decl: { data: 'home' } }),
        ),
      )
    expect(set(12)).toEqual([])
    expect(set(13)[0]).toContain('at most 12')
  })
})
