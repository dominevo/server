/**
 * The generic MCP client over the hub's tool catalog (planning#1392).
 *
 * The hub serves the tools (`mcp.listTools`: the cap methods that declare `mcp:`,
 * filtered to the caller). A client lists them, registers each, and forwards a
 * call to its method — nothing here knows a tool by name. A new tool is a new
 * backend method with `mcp:` beside it: zero client code.
 *
 *   - a `read` tool is a GET of its method;
 *   - a `write` tool goes through the mutation gate once, here: a dry run that
 *     sends nothing and returns a one-shot token bound to the arguments, then the
 *     same arguments with the token execute one POST (D836, ADR-0974);
 *   - every answer is redacted by declaration and bounded before it leaves.
 *
 * A hub without the catalog is not an error to hide: the caller gets a typed
 * `no-catalog` and the sentence to show.
 */
import { McpToolListOutputSchema, type McpToolEntry } from '@dominevo/types'
import { HubHttpError, HubRpcError, type HubClient } from '../hub/hub-client.js'
import { runGated, type GatedResult, type MutationGate } from './mutation-gate.js'
import { toToolOutput } from './redact.js'
import { isSecretBearing } from './query-gate.js'

/** The hub path of the catalog. */
export const CATALOG_PATH = 'mcp.listTools'

/** One line, shown wherever the hub's tools are missing because the hub cannot list them. */
export const NO_CATALOG_REASON =
  'this hub does not serve a tool catalog (mcp.listTools): update the hub to a version that does — until then only the local tools are available'

/** One line: the hub answered but this credential may not read the catalog. */
export const UNAUTHORIZED_REASON =
  'the hub refused this login the tool catalog (mcp.listTools): sign in again with `dominevo login` — until then only the local tools are available'

export type CatalogLoad =
  | { readonly ok: true; readonly tools: readonly McpToolEntry[] }
  | {
      readonly ok: false
      readonly reason: 'no-catalog' | 'unauthorized' | 'unreachable'
      readonly message: string
    }

function statusOf(err: unknown): number | null {
  return err instanceof HubRpcError || err instanceof HubHttpError ? err.status : null
}

/** Ask the hub which tools THIS credential may use. Never throws. */
export async function loadMcpCatalog(client: HubClient): Promise<CatalogLoad> {
  let raw: unknown
  try {
    raw = await client.call('GET', CATALOG_PATH, undefined)
  } catch (err) {
    const status = statusOf(err)
    if (status === 404) return { ok: false, reason: 'no-catalog', message: NO_CATALOG_REASON }
    if (status === 401 || status === 403)
      return { ok: false, reason: 'unauthorized', message: UNAUTHORIZED_REASON }
    const detail = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      reason: 'unreachable',
      message: `the hub's tool catalog could not be read: ${detail}`,
    }
  }
  const parsed = McpToolListOutputSchema.safeParse(raw)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    const where = first ? `${first.path.join('.')}: ${first.message}` : 'unexpected shape'
    return {
      ok: false,
      reason: 'unreachable',
      message: `the hub's tool catalog has an unexpected shape (${where}) — the hub and this client may be on different versions`,
    }
  }
  return { ok: true, tools: parsed.data.tools }
}

export type CatalogCallResult =
  | { readonly status: 'ok'; readonly result: unknown }
  | { readonly status: 'refused'; readonly reason: string }
  | { readonly status: 'failed'; readonly reason: string }
  | GatedResult

/** What a tool call becomes on the wire: the arguments the assistant sent, minus nothing. */
function inputOf(args: unknown): unknown {
  if (args === null || typeof args !== 'object' || Object.keys(args).length === 0) return undefined
  return args
}

/**
 * What the write would act on, read with the tool's declared preview query and the same input.
 * A throw, or an answer of `null` (the thing the input names is not there), refuses the dry run:
 * no token is minted for a change to something that does not exist.
 */
async function previewOf(client: HubClient, path: string, input: unknown): Promise<unknown> {
  const answer = await client.call('GET', path, input)
  if (answer === null || answer === undefined) {
    throw new Error(`${path} found nothing for this input — nothing to change`)
  }
  return toToolOutput(answer)
}

/** Forward one tool call to its method. `args` excludes `confirm_token`, passed beside it. */
export async function runCatalogTool(
  gate: MutationGate,
  client: HubClient,
  tool: McpToolEntry,
  args: unknown,
  confirmToken: string | undefined,
  /** Who calls: the hub and the login a write's confirmation belongs to. */
  caller?: string,
): Promise<CatalogCallResult> {
  if (isSecretBearing(tool.path)) {
    return {
      status: 'refused',
      reason: `${tool.path} returns secret material; an MCP tool never reads it`,
    }
  }
  const input = inputOf(args)
  const withheld = Object.keys(input ?? {}).filter((name) => tool.omit.includes(name))
  if (withheld.length > 0) {
    return {
      status: 'refused',
      reason: `${tool.tool} does not take ${withheld.join(', ')}: the hub withholds ${withheld.length === 1 ? 'that field' : 'those fields'} from this tool`,
    }
  }
  try {
    if (tool.effect === 'read') {
      return { status: 'ok', result: toToolOutput(await client.call('GET', tool.path, input)) }
    }
    return await runGated(
      gate,
      {
        tool: tool.tool,
        dryRun: async () => ({
          confirmable: true,
          describe: {
            tool: tool.tool,
            method: tool.path,
            input: toToolOutput(input),
            ...(tool.preview === null
              ? {}
              : { current: await previewOf(client, tool.preview, input) }),
          },
        }),
        execute: async () => toToolOutput(await client.call('POST', tool.path, input)),
      },
      input,
      confirmToken,
      caller,
    )
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return { status: 'failed', reason: `${tool.path}: ${detail}` }
  }
}
