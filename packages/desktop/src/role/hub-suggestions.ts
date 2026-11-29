/**
 * Hub suggestions for the viewer's setup page: the hubs found on the LAN over
 * mDNS (`_dominevo._tcp`, D838), shown as one-click suggestions.
 *
 * The browse itself is `browseHubsMdns` from `packages/develop/src/hub-discovery`
 * — the CLI's own parser, bundled into the shell (see `tsup.config.ts`), so
 * there is one reading of the advertisement. This module only bounds it,
 * de-duplicates by hub identity, and turns "nothing" and "failed" into answers
 * the page can say out loud.
 *
 * A suggestion is NOT a trust decision. Clicking one fills the address field
 * and submits the same form a typed address does; the certificate trust page
 * (`viewer-window.ts`) is still the only way a hub's certificate is accepted.
 */
import type { BrowseOptions, MdnsHub } from '@dominevo/hub-discovery'

/** How long one browse listens before it answers. */
export const HUB_BROWSE_TIMEOUT_MS = 4000

/** IPC channel the setup page's preload invokes. */
export const BROWSE_HUBS_CHANNEL = 'dominevo:setup:browse-hubs'

export interface HubSuggestion {
  /** Base https URL, no trailing slash — what the address field receives. */
  readonly url: string
  /** What the operator reads: the hub id when announced, else the node id, else the host. */
  readonly label: string
  readonly hubId: string | null
  readonly version: string | null
}

export type HubSuggestionsResult =
  | { readonly status: 'found'; readonly hubs: readonly HubSuggestion[] }
  | { readonly status: 'none' }
  | { readonly status: 'error'; readonly message: string }

export interface HubSuggestionsDeps {
  readonly browse: (options: BrowseOptions) => Promise<readonly MdnsHub[]>
  /** The shell log (`shell.log`), one line per call. */
  readonly log: (line: string) => void
  readonly timeoutMs?: number
}

function labelOf(hub: MdnsHub): string {
  if (hub.hubId !== undefined) return hub.hubId
  if (hub.nodeId !== null) return hub.nodeId
  return new URL(hub.url).host
}

/** One suggestion per hub identity: a hub reached on several addresses is listed once. */
export function toSuggestions(hubs: readonly MdnsHub[]): readonly HubSuggestion[] {
  const seen = new Set<string>()
  const out: HubSuggestion[] = []
  for (const hub of hubs) {
    const key = hub.hubId ?? hub.url
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      url: hub.url,
      label: labelOf(hub),
      hubId: hub.hubId ?? null,
      version: hub.version,
    })
  }
  return out
}

/** Browse once, bounded. Never throws: a failure is `error`, an empty LAN is `none`. */
export async function findHubSuggestions(deps: HubSuggestionsDeps): Promise<HubSuggestionsResult> {
  const problems: string[] = []
  try {
    const hubs = await deps.browse({
      timeoutMs: deps.timeoutMs ?? HUB_BROWSE_TIMEOUT_MS,
      onProblem: (message) => problems.push(message),
    })
    const suggestions = toSuggestions(hubs)
    if (suggestions.length > 0) {
      deps.log(`[viewer] hub search found ${suggestions.length} hub(s)`)
      return { status: 'found', hubs: suggestions }
    }
    if (problems.length > 0) {
      const message = problems[0] ?? 'the network search failed'
      deps.log(`[viewer] hub search failed: ${message}`)
      return { status: 'error', message }
    }
    deps.log('[viewer] hub search found no hub on this network')
    return { status: 'none' }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    deps.log(`[viewer] hub search failed: ${message}`)
    return { status: 'error', message }
  }
}

/** The slice of Electron's `ipcMain` the handler needs; a fake implements it in specs. */
export interface HubSuggestionsIpc {
  handle(channel: string, listener: () => Promise<HubSuggestionsResult>): void
}

/**
 * Register the browse handler. A "Search again" pressed while a browse runs
 * joins it — one multicast socket at a time.
 */
export function registerHubSuggestionsHandler(
  ipc: HubSuggestionsIpc,
  deps: HubSuggestionsDeps,
): void {
  let inFlight: Promise<HubSuggestionsResult> | null = null
  ipc.handle(BROWSE_HUBS_CHANNEL, () => {
    if (inFlight !== null) return inFlight
    const run = findHubSuggestions(deps).finally(() => {
      inFlight = null
    })
    inFlight = run
    return run
  })
}
