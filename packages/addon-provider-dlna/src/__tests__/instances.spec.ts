import { readFileSync } from 'node:fs'
import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildDlnaInstances, dlnaRecordKinds } from '../instances.js'

interface Manifest {
  readonly dominevo: { readonly addons: readonly { readonly instanceMode?: string }[] }
}

describe('the DLNA integration', () => {
  it('is one at most, in what it describes and in the manifest, and is filled by a scan', async () => {
    const manifest: Manifest = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    )
    const world = makeInMemoryRecords('provider-dlna')
    await world.records.declare(dlnaRecordKinds)
    const described = await buildDlnaInstances(world.records).describe()
    expect(described).toMatchObject({ instanceMode: 'single', role: 'devices', canTest: false })
    expect(manifest.dominevo.addons.map((a) => a.instanceMode)).toEqual(['unique'])
  })
})
