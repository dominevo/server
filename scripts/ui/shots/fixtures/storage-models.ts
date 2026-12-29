/**
 * System → Data → Storage with the rows the system keeps for the AI models, one per node: the disk
 * has room, the free space is under the limit, the node did not measure, the node is offline. Same
 * invented locations as `storage.ts` beside them.
 */
import { defineFixtures } from './_define'
import storageArea, {
  STORAGE_CREATE_FORM,
  STORAGE_DECLARATIONS,
  STORAGE_EDIT_FORM,
  STORAGE_INSTANCES,
  STORAGE_KINDS,
  STORAGE_LOCATIONS,
} from './storage'

const GB = 1024 ** 3
const TYPE = 'models'

interface ModelsRow {
  readonly id: string
  readonly node: string
  readonly nodeId: string
  readonly path: string
  readonly limit: number
  readonly disk: { readonly total: number; readonly free: number } | null
  readonly held: number | null
  readonly online: boolean
}

const ROWS: readonly ModelsRow[] = [
  {
    id: 'models:default',
    node: 'Hub',
    nodeId: 'hub',
    path: '/data/models',
    limit: 5,
    disk: { total: 466, free: 212 },
    held: 14.2,
    online: true,
  },
  {
    id: 'models:garage',
    node: 'Garage',
    nodeId: 'garage',
    path: '/data/models',
    limit: 20,
    disk: { total: 118, free: 11.4 },
    held: 23.6,
    online: true,
  },
  {
    id: 'models:workshop',
    node: 'Workshop',
    nodeId: 'workshop',
    path: '/srv/dominevo/data/models',
    limit: 5,
    disk: null,
    held: null,
    online: true,
  },
  {
    id: 'models:attic',
    node: 'Attic',
    nodeId: 'attic',
    path: '/data/models',
    limit: 5,
    disk: null,
    held: null,
    online: false,
  },
]

const nameOf = (row: ModelsRow): string => `AI models (${row.node})`

const LOCATIONS = ROWS.map((row) => ({
  id: row.id,
  type: TYPE,
  displayName: nameOf(row),
  namedBySystem: true,
  providerId: 'filesystem-storage',
  config: { basePath: row.path, minFreeGb: row.limit },
  nodeId: row.nodeId,
  isSystem: false,
  enabled: true,
  mode: 'active',
  capacity:
    row.disk === null
      ? null
      : { totalBytes: row.disk.total * GB, availableBytes: row.disk.free * GB },
  ...(row.held === null
    ? {}
    : { owned: { bytes: Math.round(row.held * GB), measuredAtMs: 1_790_000_000_000 } }),
}))

const INSTANCES = ROWS.map((row) => ({
  id: row.id,
  name: nameOf(row),
  kind: TYPE,
  configured: true,
  enabled: true,
  formValues: {
    providerId: 'filesystem-storage',
    mode: 'active',
    nodeId: row.nodeId,
    basePath: row.path,
    minFreeGb: row.limit,
  },
  status: { state: 'ok', label: 'active' },
}))

const DECLARATION = {
  id: TYPE,
  displayName: 'AI models',
  cardinality: 'single',
  access: 'local-path',
  perNode: true,
  whenFull: 'refuse-writes',
}

/** What the hub answers for a row it keeps: the one setting there is. */
const FORM = {
  sections: [
    {
      id: 'keep-free',
      title: 'Free space',
      titleKey: 'server:keepFreeSection.s_keep-free.title',
      columns: 1,
      fields: [
        {
          type: 'number',
          key: 'minFreeGb',
          label: 'Keep free (GB)',
          labelKey: 'server:keepFreeSection.s_keep-free.minFreeGb.label',
          description:
            'New AI models are not downloaded if less than this would stay free; models in use can go down to 1 GB, and nothing is deleted.',
          descriptionKey: 'server:keepFreeSection.s_keep-free.minFreeGb.description',
          min: 0,
        },
      ],
    },
  ],
}

const KIND = {
  id: TYPE,
  label: DECLARATION.displayName,
  functionCap: 'storage',
  canTest: false,
  creatable: false,
}

export default defineFixtures({
  area: 'storage-models',
  description: 'Storage page: the AI models folder of each node beside the usual locations.',
  handlers: {
    ...storageArea.handlers,
    'storage.listLocations': [...STORAGE_LOCATIONS, ...LOCATIONS],
    'storage.listLocationDeclarations': [...STORAGE_DECLARATIONS, DECLARATION],
    'integrationInstances.describe': {
      role: 'services',
      instanceMode: 'multiple',
      kind: 'location',
      canTest: true,
      mintsId: true,
      kinds: [...STORAGE_KINDS, KIND],
    },
    'integrationInstances.instanceFormSchema': (i: { id?: string | null }) => {
      if (i.id === undefined || i.id === null || i.id === '') return STORAGE_CREATE_FORM
      return ROWS.some((row) => row.id === i.id) ? FORM : STORAGE_EDIT_FORM
    },
    'integrationInstances.listInstances': (i: { addonId: string }) =>
      i.addonId === 'storage-orchestrator' ? [...STORAGE_INSTANCES, ...INSTANCES] : [],
    'nodes.directory': {
      complete: true,
      nodes: ROWS.map((row) => ({
        id: row.nodeId,
        name: row.node,
        isHub: row.nodeId === 'hub',
        isOnline: row.online,
      })),
    },
  },
})
