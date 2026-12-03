/**
 * The capability definitions an agent DECLARES — hand-curated, because nothing else teaches an
 * agent a capability: `buildAgentOwnManifest` reports to the hub only what is declared here, so a
 * capability an agent boots but does not declare is invisible to the hub ("not available on node X").
 * Every name in the resolved `AGENT_INFRA` plan must appear here (spec-pinned).
 */
import {
  audioAnalyzerCapability,
  dataStoreProviderCapability,
  decoderCapability,
  egressRoutesCapability,
  filesystemBrowseCapability,
  logDestinationCapability,
  metricsProviderCapability,
  motionDetectionCapability,
  nodeCertificatesCapability,
  pipelineExecutorCapability,
  pipelineRunnerCapability,
  platformProbeCapability,
  serverManagementCapability,
  settingsStoreCapability,
  storageCapability,
  storageProviderCapability,
} from '@dominevo/types'

export const AGENT_DECLARED_CAPABILITIES = [
  storageCapability,
  storageProviderCapability,
  // The path browser for "add a storage location on this node" — the agent
  // registers the provider since day one, but without DECLARING the cap
  // here the hub's manifest never learns of it and node-routed browse
  // answers "not available on node X" (2026-07-30 fix).
  filesystemBrowseCapability,
  // The agent runs the same two-addon data topology as the hub (D44):
  // `settings-store` is the door served by storage-orchestrator,
  // `data-store-provider` is the engine sqlite-settings registers. BOTH
  // must be declared here — this array is hand-curated and nothing else
  // teaches an agent a capability, so omitting the engine leaves the
  // agent's door with nothing behind it.
  settingsStoreCapability,
  dataStoreProviderCapability,
  logDestinationCapability,
  metricsProviderCapability,
  decoderCapability,
  motionDetectionCapability,
  pipelineExecutorCapability,
  pipelineRunnerCapability,
  audioAnalyzerCapability,
  platformProbeCapability,
  serverManagementCapability,
  // Certificates of THIS node, called by the hub (D856): mesh leaf renewal and the
  // hub-issued HTTPS leaf. Provided by the runtime, like `server-management`.
  nodeCertificatesCapability,
  // Node-hosted: its provider on every node runs the routes that name that node, so the hub
  // must learn an agent provides it or `egressRoutes.testRoute {nodeId}` answers "not
  // available on node X" (planning#858). Every `AGENT_INFRA` capability belongs here — the
  // spec `agent-declared-capabilities.spec.ts` pins it.
  egressRoutesCapability,
] as const
