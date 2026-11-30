/**
 * System → Addons (`/system/addons`): a populated installed roster — an update,
 * a held update, a failed runner, a health failure, a bundle, a dev link and a
 * system addon — with per-node deployment, docs and a changelog for the detail
 * window. Invented data only.
 */
import { defineFixtures } from './_define'

interface Proc {
  readonly pid?: number
  readonly mode: string
  readonly state: string
  readonly reason?: string
}

function addon(
  id: string,
  name: string,
  description: string,
  version: string,
  process: Proc,
  extra: Record<string, unknown> = {},
  caps: readonly string[] = [],
  pkg: string = `@dominevo/addon-${id}`,
) {
  return {
    manifest: {
      id,
      name,
      description,
      version,
      packageName: pkg,
      packageVersion: version,
      capabilities: caps,
    },
    source: 'installed',
    installSource: 'npm',
    process,
    hasBackup: false,
    health: null,
    declaration: { execution: { placement: 'any-node' } },
    ...extra,
  }
}

const RUNNING = { pid: 4101, mode: 'forked', state: 'running' }

const LIST = [
  addon(
    'pipeline-orchestrator',
    'Pipeline orchestrator',
    'Orchestrates detection, tracking and media per camera',
    '0.1.17',
    RUNNING,
    {},
    ['pipeline-orchestrator'],
  ),
  addon('reolink', 'Reolink', 'Reolink cameras, doorbells and NVRs', '0.2.4', RUNNING, {}, [
    'device-provider',
  ]),
  addon(
    'notification-center',
    'Notification center',
    'Rules, outbox and notifiers',
    '0.1.9',
    RUNNING,
    {},
    ['notification-rules'],
  ),
  addon('hikvision', 'Hikvision', 'Hikvision cameras and NVRs over ISAPI', '0.3.2', RUNNING, {}, [
    'device-provider',
  ]),
  addon(
    'homematic',
    'Homematic',
    'CCU devices through XML-RPC',
    '0.1.4',
    { pid: 4103, mode: 'forked', state: 'failed' },
    {
      health: {
        phase: 'failed',
        retryCount: 3,
        firstFailureAt: 1,
        lastAttemptAt: 2,
        lastError: { message: 'Init failed: CCU unreachable' },
        nextRetryAt: null,
        alertEmitted: true,
        retrying: false,
        inGracePeriod: false,
      },
    },
    ['device-provider'],
  ),
  addon('onvif', 'ONVIF', 'Any ONVIF camera', '0.2.0', RUNNING, { installSource: 'local' }, [
    'device-provider',
  ]),
  addon(
    'object-detection',
    'Object detection',
    'Detection engines per node and device',
    '0.4.1',
    RUNNING,
  ),
  addon('recorder', 'Recorder', 'Continuous and event recording', '0.2.9', RUNNING),
  addon('auth', 'Authentication', 'Users, sessions, passkeys', '0.1.11', RUNNING, {
    protected: true,
  }),
  addon(
    'admin-ui',
    'Admin UI',
    'This interface',
    '0.1.17',
    { mode: 'in-process', state: 'running' },
    {},
  ),
]

const NODES = [
  { nodeId: 'hub', name: 'Home hub', status: 'online' },
  { nodeId: 'garage-nuc', name: 'Garage NUC', status: 'online' },
]

export default defineFixtures({
  area: 'addons-page',
  description: 'populated Addons page: roster, updates, node status, docs',
  handlers: {
    'addons.list': LIST,
    'integrations.getAvailableTypes': [{ addonId: 'reolink' }],
    'addons.listUpdates': [
      {
        name: '@dominevo/addon-pipeline-orchestrator',
        currentVersion: '0.1.17',
        latestVersion: '0.1.18',
        isSystem: false,
        category: 'addon',
        requiresRestart: false,
      },
      {
        name: '@dominevo/addon-notification-center',
        currentVersion: '0.1.9',
        latestVersion: '0.1.10',
        isSystem: false,
        category: 'addon',
        requiresRestart: false,
      },
      {
        name: '@dominevo/addon-reolink',
        currentVersion: '0.2.4',
        latestVersion: '0.2.5',
        isSystem: false,
        category: 'addon',
        requiresRestart: false,
        blockedBy: [{ kind: 'server-too-old', required: '0.1.18' }],
      },
    ],
    'addons.listInstallations': { installations: [], unreachable: [] },
    'nodes.clusterAddonStatus': Object.fromEntries(
      LIST.map((a) => [
        a.manifest.id,
        {
          hubVersion: a.manifest.version,
          nodes: NODES.map((n) => ({
            ...n,
            version: a.manifest.version,
            synced: true,
          })),
        },
      ]),
    ),
    'addons.getPackageDocs': (input: { name?: string; version?: string } | undefined) => ({
      name: input?.name ?? '@dominevo/addon-reolink',
      version: input?.version ?? '0.2.4',
      readme: {
        status: 'ok',
        markdown:
          '# Reolink\n\nCameras, doorbells and NVRs.\n\n## Settings\n\nCredentials are stored in the keychain.\n',
      },
      changelog: {
        status: 'ok',
        markdown:
          '# Changelog\n\n## 0.2.5\n\n- Doorbell press events.\n\n## 0.2.4\n\n- Faster snapshots.\n\n## 0.2.3\n\n- Fixed login retry.\n',
      },
    }),
    'addons.getVersions': [
      { version: '0.2.5', distTags: ['latest'] },
      { version: '0.2.4', distTags: [] },
    ],
    'addons.getAutoUpdateSettings': {
      channel: 'off',
      intervalSeconds: 21600,
      updateCheckIntervalSeconds: 21600,
    },
    'addons.getAddonAutoUpdate': 'inherit',
    'addons.getLastRestart': null,
    'addons.listJobs': [],
    'addons.searchAvailable': [],
  },
})
