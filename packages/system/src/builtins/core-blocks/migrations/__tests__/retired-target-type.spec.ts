/**
 * A stored core block whose `new` target names a device type D1033 retired (`thermostat`)
 * is READ as its live type by every core-blocks migration, not skipped as unreadable
 * (planning#815: three blocks sat unmigrated, `target.type` failing the strict enum).
 * Run through the REAL records engine with the customize-kind stamp as the witness.
 */
import {
  type Composition,
  type CompositionFeature,
  DeviceType,
  CoreBlockSchema,
  createRecordsAccess,
  defineAddonMigrations,
} from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../../sqlite-storage/__tests__/support/records-world.js'
import { coreBlocksRecordKinds, type CoreBlockRowBody } from '../../record-kinds.js'
import { recordingLogger } from '../../__tests__/fixtures.js'
import {
  ADDON_MIGRATIONS,
  CUSTOMIZE_KIND_DISCRIMINANT_ID,
  coreBlocksMigrationPorts,
} from '../index.js'
import { NO_REMOTE_PORTS } from './no-remote-ports.js'

const SOURCE = { addonId: 'provider-x', stableId: 'plug-MARK' }

const POWER_OLD: CompositionFeature = {
  kind: 'fields',
  cap: 'power-source',
  fields: { switchOn: { kind: 'from', source: SOURCE, cap: 'switch', fieldPath: 'on' } },
}

function retiredRow(): CoreBlockRowBody {
  const composition: Composition = {
    target: { kind: 'new', type: DeviceType.Climate },
    features: [POWER_OLD],
  }
  const block = CoreBlockSchema.parse({
    id: 'retired',
    name: 'name-retired',
    code: '',
    enabled: true,
    source: { kind: 'composition', composition },
    createdBy: 'marker-retired',
    createdAt: 10,
    updatedAt: 20,
    status: 'stopped',
    lastChangedAt: 20,
  })
  // The row as an older build stored it: the retired type name, written raw.
  const stored = {
    ...block,
    source: {
      kind: 'composition',
      composition: { ...composition, target: { kind: 'new', type: 'thermostat' } },
    },
  }
  return { name: block.name, enabled: block.enabled, updatedAt: block.updatedAt, block: stored }
}

const NOW = 5_000
let records: ReturnType<typeof createRecordsAccess>

beforeEach(async () => {
  const world = makeRecordsWorld()
  await world.provider.init()
  records = createRecordsAccess({
    owner: 'core-blocks',
    transport: world.transportFor('core-blocks'),
    secrets: null,
  })
  await records.declare(coreBlocksRecordKinds)
  await records.kind(coreBlocksRecordKinds.blocks).put({ id: 'retired', data: retiredRow() })
})

describe('core-blocks migrations read a retired target type as its live type', () => {
  it('the customize-kind stamp migrates the block instead of skipping it', async () => {
    const handle = records.kind(coreBlocksRecordKinds.blocks)
    const { logger, lines } = recordingLogger()
    const ports = { ...coreBlocksMigrationPorts(handle, logger, () => NOW), ...NO_REMOTE_PORTS }
    const migration = defineAddonMigrations(ADDON_MIGRATIONS, ports).find(
      (m) => m.meta.id === CUSTOMIZE_KIND_DISCRIMINANT_ID,
    )
    if (migration === undefined) throw new Error('migration is not in the catalogue')
    const out = await migration.execute()
    if (out.kind !== 'procedure') throw new Error(`expected a procedure result, got ${out.kind}`)
    expect(out.result.outcome).toBe('done')
    expect(lines.some((l) => l.level === 'warn')).toBe(false)
    const row = await handle.get('retired')
    const block = CoreBlockSchema.parse(row?.data.block)
    const composition = block.source?.kind === 'composition' ? block.source.composition : null
    expect(composition?.target).toEqual({ kind: 'new', type: DeviceType.Climate })
    expect(composition?.features[0]).toMatchObject({ customizeKind: 'power-source' })
    expect(block).toMatchObject({ name: 'name-retired', createdBy: 'marker-retired' })
  })
})
