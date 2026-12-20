/** The pure checks of the MCP tool declarations (planning#1392), apart from the codegen that reads the caps. */
import type { McpToolDecl } from '../../packages/types/src/capabilities/capability-definition.js'

const TOOL_NAME = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/

export interface McpToolRow {
  readonly path: string
  readonly decl: McpToolDecl
  readonly kind: string
}

/** The findings that make the declaration set invalid; empty when it is sound. */
export function mcpToolProblems(rows: readonly McpToolRow[]): readonly string[] {
  const problems: string[] = []
  const seen = new Map<string, string>()
  for (const row of rows) {
    const { tool, effect } = row.decl
    if (!TOOL_NAME.test(tool)) problems.push(`${row.path}: tool "${tool}" is not snake_case`)
    const first = seen.get(tool)
    if (first !== undefined)
      problems.push(`${row.path}: tool "${tool}" is already declared by ${first}`)
    else seen.set(tool, row.path)
    if (effect === 'read' && row.kind !== 'query')
      problems.push(`${row.path}: a read tool must be a query, this is a ${row.kind}`)
    if (effect === 'write' && row.kind !== 'mutation')
      problems.push(`${row.path}: a write tool must be a mutation, this is a ${row.kind}`)
  }
  return problems
}
