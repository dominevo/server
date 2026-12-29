/** The built-in models as one node sees them, and the one mark per ability. */
import * as path from 'node:path'
import type { AiNodeFacts } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { catalogOfNode } from '../engines/node-catalog.js'
import { LLM_MODEL_CATALOG } from '../runtime/llm-model-catalog.js'
import { roomyNode } from './support/node-models.js'

const CATALOG = LLM_MODEL_CATALOG.map(({ meta }) => meta)
const sizeOf = (id: string): number =>
  CATALOG.find((model) => model.id === id)?.builds[0]?.files.reduce(
    (sum, { sizeBytes }) => sum + sizeBytes,
    0,
  ) ?? 0
const catalog = (facts: Partial<AiNodeFacts> = {}) => catalogOfNode(CATALOG, roomyNode(facts), [])
const marks = (facts: Partial<AiNodeFacts>, ability: string): string[] =>
  catalog(facts).flatMap(({ id, recommendedFor }) => (recommendedFor.includes(ability) ? [id] : []))

describe('the recommended model', () => {
  it('is one per ability', () => {
    expect(marks({}, 'chat')).toHaveLength(1)
    expect(marks({}, 'pictures')).toHaveLength(1)
  })

  it('is the largest that leaves half of the memory to the node', () => {
    const [roomy = ''] = marks({ availableRamBytes: 200_000_000_000 }, 'chat')
    expect(sizeOf(roomy)).toBe(Math.max(...CATALOG.map(({ id }) => sizeOf(id))))
    const [small = ''] = marks({ availableRamBytes: 5_000_000_000 }, 'chat')
    expect(sizeOf(small)).toBeLessThanOrEqual(2_500_000_000)
  })

  it('is the smallest that fits when none is that small, or when the memory is not known', () => {
    const smallest = Math.min(...CATALOG.map(({ id }) => sizeOf(id)))
    const [tight = ''] = marks({ availableRamBytes: smallest + 1 }, 'chat')
    expect(sizeOf(tight)).toBe(smallest)
    const [unknown = ''] = marks({ availableRamBytes: null }, 'chat')
    expect(sizeOf(unknown)).toBe(smallest)
  })

  it('is nothing where nothing fits', () => {
    expect(marks({ availableRamBytes: 1 }, 'chat')).toEqual([])
    expect(marks({ platform: 'win32', engines: [] }, 'chat')).toEqual([])
  })
})

describe('the catalogue of a node', () => {
  it('says of every build whether it fits, and that its speed was not measured', () => {
    for (const { builds } of catalog()) {
      expect(builds.map(({ platform, fit }) => [platform, fit.fits])).toEqual([
        ['darwin/arm64', false],
        ['linux/x64', true],
      ])
      expect(builds.every(({ speed }) => speed === null)).toBe(true)
    }
  })

  it('the model that is running fits, whatever the memory is now', () => {
    const id = CATALOG[0]?.id ?? ''
    const facts = roomyNode({ availableRamBytes: 1 })
    const fits = (runningModelId?: string) =>
      catalogOfNode(CATALOG, facts, [], runningModelId)
        .find((model) => model.id === id)
        ?.builds.some(({ fit }) => fit.fits)
    expect(fits()).toBe(false)
    expect(fits(id)).toBe(true)
  })

  it('a projector under the name it was published with is here', () => {
    const model = CATALOG.find(({ abilities }) => abilities.includes('pictures'))
    const files = model?.builds[0]?.files ?? []
    const installed = files.map(({ url, sizeBytes }) => ({ file: path.basename(url), sizeBytes }))
    expect(files[1]?.filename).not.toBe(installed[1]?.file)
    const facts = roomyNode({ freeDiskBytes: 0 })
    const entry = catalogOfNode(CATALOG, facts, installed).find(({ id }) => id === model?.id)
    expect(entry?.builds.some(({ fit }) => fit.fits)).toBe(true)
  })

  it('a model whose files are here needs no room on the disk', () => {
    const [model] = CATALOG
    const [file] = model?.builds[0]?.files ?? []
    if (model === undefined || file === undefined) throw new Error('empty catalogue')
    const facts = roomyNode({ freeDiskBytes: 0 })
    const fitOf = (installed: readonly { file: string; sizeBytes: number }[]) =>
      catalogOfNode(CATALOG, facts, installed)
        .find(({ id }) => id === model.id)
        ?.builds.find(({ platform }) => platform === 'linux/x64')?.fit
    expect(fitOf([])).toMatchObject({ fits: false, reason: 'disk' })
    expect(fitOf([{ file: file.filename, sizeBytes: file.sizeBytes }])).toMatchObject({
      fits: true,
    })
    // A half file under the right name is not the file.
    expect(fitOf([{ file: file.filename, sizeBytes: 5 }])).toMatchObject({ fits: false })
  })
})
