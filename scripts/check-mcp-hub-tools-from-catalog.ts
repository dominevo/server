#!/usr/bin/env tsx
/**
 * A hub-backed MCP tool comes from the hub's catalog, never from a hand-written client.
 *
 * A cap method that carries `mcp:` is served by `mcp.listTools`; the public CLI
 * (`packages/cli/src/mcp`) and `packages/develop/src/mcp` list it from there
 * and call the backing method generically. A hand-written tool of the same
 * name would be a second copy that drifts (its own input schema, its own
 * gate), and the catalog entry would be skipped as a name clash.
 *
 * The guard reads every tool name out of the generated `METHOD_MCP_TOOLS` map
 * and refuses a quoted occurrence of one in the client sources. The one file
 * allowed to NAME them is the `api_call` policy (`CURATED_OWNERS`), which maps a
 * method to the tool that owns it so the generic call refuses to bypass the
 * tool; deriving that table from `mcp:` is a later phase.
 *
 * Textual: a name assembled at runtime passes. Comment-only lines are skipped.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const GENERATED = 'packages/types/src/generated/method-mcp-tools.ts'
const CLIENT_ROOTS = ['packages/cli/src/mcp', 'packages/develop/src/mcp']
const ALLOWED = new Set(['packages/develop/src/mcp/api-call-policy.ts'])
const SOURCE_RE = /\.(?:ts|tsx|mts|cts)$/
const NON_RUNTIME_RE = /\.(?:spec|test|d)\.(?:ts|tsx|mts|cts)$/

export interface HandWrittenCatalogToolFinding {
  readonly file: string
  readonly line: number
  readonly tool: string
}

/** Every `"tool":"<name>"` of the generated map. */
export function catalogToolNames(generatedSource: string): string[] {
  return [...generatedSource.matchAll(/"tool"\s*:\s*"([a-z0-9_]+)"/g)].flatMap((m) =>
    m[1] === undefined ? [] : [m[1]],
  )
}

function isCommentLine(text: string): boolean {
  const t = text.trimStart()
  return t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')
}

export function findHandWrittenCatalogTools(
  tools: readonly string[],
  files: readonly { readonly rel: string; readonly content: string }[],
): HandWrittenCatalogToolFinding[] {
  const findings: HandWrittenCatalogToolFinding[] = []
  for (const { rel, content } of files) {
    if (ALLOWED.has(rel)) continue
    for (const [i, text] of content.split('\n').entries()) {
      if (isCommentLine(text)) continue
      for (const tool of tools) {
        if (new RegExp(`['"\`]${tool}['"\`]`).test(text)) {
          findings.push({ file: rel, line: i + 1, tool })
        }
      }
    }
  }
  return findings
}

function walk(dir: string, out: string[]): void {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (name === '__tests__' || name === 'node_modules' || name === 'dist') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (SOURCE_RE.test(name) && !NON_RUNTIME_RE.test(name)) out.push(full)
  }
}

function main(): void {
  const tools = catalogToolNames(readFileSync(path.join(ROOT, GENERATED), 'utf-8'))
  const paths: string[] = []
  for (const r of CLIENT_ROOTS) walk(path.join(ROOT, r), paths)
  const files = paths.map((p) => ({
    rel: path.relative(ROOT, p).split(path.sep).join('/'),
    content: readFileSync(p, 'utf-8'),
  }))
  const findings = findHandWrittenCatalogTools(tools, files)
  if (findings.length === 0) {
    console.log(
      `check-mcp-hub-tools-from-catalog: ${tools.length} catalog tools, none named in ${files.length} client files outside the api_call policy`,
    )
    return
  }
  console.error(
    'check-mcp-hub-tools-from-catalog: a tool whose method carries `mcp:` comes from the hub catalog (mcp.listTools), not from a hand-written client tool:',
  )
  for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.tool}`)
  process.exit(1)
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main()
}
