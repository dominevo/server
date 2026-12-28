/** The pure checks of the MCP tool declarations (planning#1392), apart from the codegen that reads the caps. */
import type { McpToolDecl } from '../../packages/types/src/capabilities/capability-definition.js'
import { isSecretBearing } from '../../packages/types/src/capabilities/mcp-secret-bearing.js'

const TOOL_NAME = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/

export interface McpToolRow {
  readonly path: string
  readonly decl: McpToolDecl
  readonly kind: string
  /** The top-level input fields of the method; `null` when its input is not an object. */
  readonly inputKeys: readonly string[] | null
  /** The kind of the cap method `decl.preview` names; `null` when the cap has no such method. */
  readonly previewKind: string | null
}

/** Few enough for a light model to choose from, and to fill in. */
export const LIGHT_TOOLS_MAX = 12
export const LIGHT_ARGUMENTS_MAX = 3

/** What a light tool owes: it only reads or proposes, and a small model can fill its arguments. */
function lightToolProblems(row: McpToolRow): readonly string[] {
  const problems: string[] = []
  if (row.decl.effect === 'write')
    problems.push(`${row.path}: a light tool (data) only reads or proposes`)
  if (row.inputKeys === null || row.inputKeys.length > LIGHT_ARGUMENTS_MAX)
    problems.push(
      `${row.path}: a light tool (data) takes an object of at most ${LIGHT_ARGUMENTS_MAX} fields`,
    )
  return problems
}

/** The findings that make the declaration set invalid; empty when it is sound. */
export function mcpToolProblems(rows: readonly McpToolRow[]): readonly string[] {
  const problems: string[] = []
  const seen = new Map<string, string>()
  for (const row of rows) {
    const { decl } = row
    const { tool, effect } = decl
    if (!TOOL_NAME.test(tool)) problems.push(`${row.path}: tool "${tool}" is not snake_case`)
    const first = seen.get(tool)
    if (first !== undefined)
      problems.push(`${row.path}: tool "${tool}" is already declared by ${first}`)
    else seen.set(tool, row.path)
    if (isSecretBearing(row.path))
      problems.push(`${row.path}: a secret-bearing method is never an MCP tool`)
    if (decl.preview !== undefined) {
      if (effect !== 'write') problems.push(`${row.path}: only a write tool has a preview`)
      else if (row.previewKind === null)
        problems.push(
          `${row.path}: preview "${decl.preview.method}" is not a method of the same cap`,
        )
      else if (row.previewKind !== 'query')
        problems.push(
          `${row.path}: preview "${decl.preview.method}" must be a query, this is a ${row.previewKind}`,
        )
    }
    if (decl.data !== undefined) problems.push(...lightToolProblems(row))
    for (const field of decl.omit ?? []) {
      if (row.inputKeys !== null && !row.inputKeys.includes(field))
        problems.push(`${row.path}: omit "${field}" is not an input field`)
    }
    if (effect === 'read' && row.kind !== 'query')
      problems.push(`${row.path}: a read tool must be a query, this is a ${row.kind}`)
    if (effect !== 'read' && row.kind !== 'mutation')
      problems.push(`${row.path}: a ${effect} tool must be a mutation, this is a ${row.kind}`)
    if (effect === 'propose' && decl.data === undefined)
      problems.push(`${row.path}: only a light tool (data) proposes`)
    if (decl.appOnly === true && decl.data === undefined)
      problems.push(`${row.path}: only a light tool (data) is for the app alone`)
  }
  const light = rows.filter((row) => row.decl.data !== undefined).length
  if (light > LIGHT_TOOLS_MAX)
    problems.push(`${light} light tools: at most ${LIGHT_TOOLS_MAX}, a light model reads them all`)
  return problems
}
