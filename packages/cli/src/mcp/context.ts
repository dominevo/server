/**
 * What every toolset of `dominevo mcp` is handed. Tests inject a fake hub
 * connection and a fake registry; production wires the CLI's credential chain.
 */
import type { ConnectOutcome, HubConnection, HubDownloader, MutationGate } from '@dominevo/develop'
import type { HostCheckReport } from '../host-check/host-check.js'
import type { HostFacts } from '../host-check/sizing.js'
import type { ApiCatalogueProvider } from '../api-catalogue/provider.js'
import type { DocsIndexProvider } from '../docs-index/provider.js'
import type { SecretDropOptions } from './secret-drop.js'
import type { ManifestProvider } from '../onboarding/manifest.js'
import type { OnboardingStateStore } from '../onboarding/state-file.js'

export interface ToolTextResult {
  [key: string]: unknown
  content: { type: 'text'; text: string }[]
  isError?: true
}

/** Resolves the hub for ONE tool call. Never throws for a missing login. */
export type HubProvider = () => Promise<ConnectOutcome>

export type FetchFn = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>

/** The machine this process runs on, as the onboarding tools read it. */
export interface HostProbe {
  check(): HostCheckReport
  /** `diskPath`: the volume recordings would go to, or null to skip the disk. */
  facts(diskPath: string | null): HostFacts
}

export interface McpContext {
  /** The running `dominevo` CLI version. */
  readonly cliVersion: string
  readonly hub: HubProvider
  readonly gate: MutationGate
  readonly fetch: FetchFn
  /** Streams a hub data-plane path to a file; absent means the real HTTP downloader. */
  readonly downloader?: (connection: HubConnection) => HubDownloader
  /** The secret-drop files (D1143): where they live and how they open; absent means the real machine. */
  readonly secretDrop?: SecretDropOptions
  /** Where exports land; absent means `~/.dominevo/exports`. */
  readonly exportDir?: string
  /** The onboarding manifest; absent means the snapshot bundled in this CLI. */
  readonly manifest?: ManifestProvider
  /** The public docs index; absent means the outline snapshot bundled in this CLI. */
  readonly docsIndex?: DocsIndexProvider
  /** The API catalogue; absent means the snapshot bundled in this CLI. */
  readonly apiCatalogue?: ApiCatalogueProvider
  /** Clock for previews that state an end time; tests inject one. */
  readonly now?: () => number
  /** Absent means the real machine. */
  readonly host?: HostProbe
  /** Absent means `~/.dominevo/onboarding.json`. */
  readonly onboardingState?: OnboardingStateStore
  /** The names of the tools this server registered; absent means not known. */
  readonly registeredTools?: () => Promise<ReadonlySet<string>>
}

/** The label every statement about the machine the MCP itself runs on carries; never a hub. */
export const THIS_COMPUTER = 'this computer (where the assistant runs)' as const
